//! A record of the messages on the main thread, for the end-to-end test only: on when `CREST_TRACE_MSGS` is set in the
//! environment, off (and nothing hooked) otherwise. The last `KEEP` entries are printed when Crest panics, so a crash in the
//! middle of tao's repaint shows which message started it: each sent message (`WH_CALLWNDPROC`, with whether another thread
//! sent it, `InSendMessageEx`, and how deep in other window procedures it came), each message taken from the queue
//! (`WH_GETMESSAGE`), and the steps of a click on the input mode icon (`note`, which is also printed at once).

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, GetClassNameW, InSendMessageEx, SetWindowsHookExW, CWPRETSTRUCT, CWPSTRUCT,
    MSG, PM_REMOVE, WH_CALLWNDPROC, WH_CALLWNDPROCRET, WH_GETMESSAGE,
};

const KEEP: usize = 400;
static ON: AtomicBool = AtomicBool::new(false);
static DEPTH: AtomicI32 = AtomicI32::new(0);
static LOG: Mutex<VecDeque<String>> = Mutex::new(VecDeque::new());
static START: OnceLock<Instant> = OnceLock::new();

/// Turns the record on, from the main thread, when the environment asks for it.
pub(crate) fn install() {
    if std::env::var_os("CREST_TRACE_MSGS").is_none() {
        return;
    }
    let _ = START.set(Instant::now());
    let tid = unsafe { GetCurrentThreadId() };
    unsafe {
        let _ = SetWindowsHookExW(WH_CALLWNDPROC, Some(sent), None, tid);
        let _ = SetWindowsHookExW(WH_CALLWNDPROCRET, Some(sent_ret), None, tid);
        let _ = SetWindowsHookExW(WH_GETMESSAGE, Some(taken), None, tid);
    }
    ON.store(true, Ordering::SeqCst);
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        dump();
        previous(info);
    }));
    note("trace on");
}

/// One step of Crest's own, from any thread.
pub(crate) fn note(what: &str) {
    if ON.load(Ordering::Relaxed) {
        let tid = unsafe { GetCurrentThreadId() };
        // Printed at once too, so the test can count Crest's own steps while it runs.
        eprintln!("crest trace: tid {tid} note {what}");
        push(format!("tid {tid} note {what}"));
    }
}

fn push(line: String) {
    let ms = START.get().map_or(0, |s| s.elapsed().as_millis());
    if let Ok(mut log) = LOG.try_lock() {
        if log.len() == KEEP {
            log.pop_front();
        }
        log.push_back(format!("{ms:>8} ms {line}"));
    }
}

fn dump() {
    if let Ok(log) = LOG.try_lock() {
        eprintln!("crest trace, last {} entries:", log.len());
        for line in log.iter() {
            eprintln!("  {line}");
        }
    }
}

fn class(hwnd: HWND) -> String {
    let mut buf = [0u16; 64];
    let n = unsafe { GetClassNameW(hwnd, &mut buf) };
    String::from_utf16_lossy(&buf[..n.max(0) as usize])
}

unsafe extern "system" fn sent(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 && lparam.0 != 0 {
        let m = unsafe { &*(lparam.0 as *const CWPSTRUCT) };
        let from = unsafe { InSendMessageEx(None) };
        let depth = DEPTH.fetch_add(1, Ordering::SeqCst);
        push(format!(
            "sent  d{depth} ismex {from:#x} {:#06x} to {:?} {} w {:#x} l {:#x}",
            m.message,
            m.hwnd.0,
            class(m.hwnd),
            m.wParam.0,
            m.lParam.0
        ));
    }
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}

unsafe extern "system" fn sent_ret(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 && lparam.0 != 0 {
        let m = unsafe { &*(lparam.0 as *const CWPRETSTRUCT) };
        let depth = DEPTH.fetch_sub(1, Ordering::SeqCst) - 1;
        push(format!(
            "ret   d{depth} {:#06x} to {:?}",
            m.message, m.hwnd.0
        ));
    }
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}

unsafe extern "system" fn taken(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 && wparam.0 as u32 == PM_REMOVE.0 && lparam.0 != 0 {
        let m = unsafe { &*(lparam.0 as *const MSG) };
        let depth = DEPTH.load(Ordering::SeqCst);
        push(format!(
            "taken d{depth} {:#06x} to {:?} {} w {:#x} l {:#x}",
            m.message,
            m.hwnd.0,
            class(m.hwnd),
            m.wParam.0,
            m.lParam.0
        ));
    }
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}
