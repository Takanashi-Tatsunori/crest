//! The bar's input language (Windows only), drawn as Windows 11's own two items by the tray: the language indicator ("ENG" over
//! "US", or the input method's glyph: Ⓙ, 한, 拼, ㄅ), shown only with two or more keyboard layouts, and the input mode icon of
//! a Chinese, Japanese or Korean input method (あ / カ / Ａ / _ｶ / _A / A, 가 / A, 中 / 英), shown whenever one is in front.
//! The language is read again when the front changes and on the shell hook's `HSHELL_LANGUAGE` (tasks.rs). The mode has no
//! event outside the app that types, so while an input method is in front it is read from the focused window's IME window
//! (`WM_IME_CONTROL`), and sent only when it changed: looked at every `MODE_EVERY` (`begin`), but asked only once the user's
//! input has been quiet a moment, once per quiet spell (input_gate.rs), never while they type. That read, and a click's switch, wait for
//! another app, so they are only done on threads of their own: never on the main thread, which runs the WebViews, nor on the
//! bar's thread, which keeps the shell hook.

use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use windows::core::{Interface, HSTRING, PCWSTR};
use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows::Win32::Globalization::{
    GetLocaleInfoEx, LCIDToLocaleName, LOCALE_SISO3166CTRYNAME, LOCALE_SISO639LANGNAME2, LOCALE_SLOCALIZEDDISPLAYNAME, LOCALE_SLOCALIZEDLANGUAGENAME,
};
use windows::Win32::System::Registry::{RegGetValueW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_MULTI_SZ, RRF_RT_REG_SZ};
use windows::Win32::UI::Shell::SHLoadIndirectString;
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};
use windows::Win32::UI::Input::Ime::ImmGetDefaultIMEWnd;
use windows::Win32::System::SystemInformation::GetTickCount64;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyboardLayout, GetKeyboardLayoutList, GetLastInputInfo, HKL, LASTINPUTINFO};
use windows::Win32::UI::TextServices::{
    CLSID_TF_InputProcessorProfiles, ITfInputProcessorProfileMgr, ITfInputProcessorProfiles, GUID_TFCAT_TIP_KEYBOARD, TF_INPUTPROCESSORPROFILE,
    TF_IPP_FLAG_ENABLED, TF_IPP_FLAG_SUBSTITUTEDBYINPUTPROCESSOR, TF_PROFILETYPE_INPUTPROCESSOR,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, GetGUIThreadInfo, GetWindowThreadProcessId, IsWindow, PostMessageW, SendMessageTimeoutW, SetForegroundWindow, GUITHREADINFO, SMTO_ABORTIFHUNG, SMTO_BLOCK,
    WM_IME_CONTROL, WM_INPUTLANGCHANGEREQUEST,
};

use super::bar;
use super::input_gate::Gate;
use super::input_pick::{self, Profile};

/// "ITA" over "IT", and the input method's name where it is more than a keyboard layout: Microsoft Pinyin, WeChat Input, Rime
/// and Sogou all share one zh-CN layout (#99). `indicator`: Windows shows the language indicator (two or more layouts);
/// `glyph`: the one character it draws for an input method in place of the two lines (Ⓙ, 한, 拼, ㄅ); `mode`: the input mode
/// icon of a Chinese, Japanese or Korean input method in front, None where there is none or it cannot be read.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct InputLang {
    lang: String,
    region: String,
    method: Option<String>,
    indicator: bool,
    glyph: Option<String>,
    mode: Option<String>,
}

/// How often the mode thread looks while a Chinese, Japanese or Korean input method is in front (it asks only when input_gate.rs lets it).
const MODE_EVERY: Duration = Duration::from_millis(200);
/// How long one read of the IME window may wait for a busy app.
const MODE_WAIT_MS: u32 = 60;
/// `WM_IME_CONTROL`'s requests (imm.h).
const IMC_GETCONVERSIONMODE: usize = 0x0001;
const IMC_SETCONVERSIONMODE: usize = 0x0002;
const IMC_GETOPENSTATUS: usize = 0x0005;
const IMC_SETOPENSTATUS: usize = 0x0006;
/// The conversion mode's bits (imm.h `IME_CMODE_*`).
const CMODE_NATIVE: u32 = 0x0001;
const CMODE_KATAKANA: u32 = 0x0002;
const CMODE_FULLSHAPE: u32 = 0x0008;
/// The primary languages with an input mode icon.
const LANG_CHINESE: u32 = 0x04;
const LANG_JAPANESE: u32 = 0x11;
const LANG_KOREAN: u32 = 0x12;
/// Bumped by `begin` and `end`: a mode thread whose number is no longer this one ends.
static RUN: AtomicU64 = AtomicU64::new(0);
/// Clicks on the input mode icon closer together than this are one click: the input method has to settle before it is asked again.
const TOGGLE_GAP: Duration = Duration::from_millis(350);
/// How long after a switch the mode is read again, for the bar to show the new one.
const TOGGLE_SETTLE: Duration = Duration::from_millis(120);
/// The language id the bar was last told of (`changed`), which the mode thread compares with the one in front (`poll`).
static SEEN_LANG: AtomicU32 = AtomicU32::new(0);
/// Set to have the mode thread read the mode at its next look (`NUDGE_EVERY`), not after the rest of `MODE_EVERY`.
static NUDGE: AtomicBool = AtomicBool::new(false);
/// How often the mode thread looks whether it was nudged.
const NUDGE_EVERY: Duration = Duration::from_millis(40);
/// A switch is under way (`taskbar_ime_toggle`): a second click waits for none, it is dropped.
static TOGGLING: AtomicBool = AtomicBool::new(false);
/// When the last switch began.
static TOGGLED_AT: Mutex<Option<Instant>> = Mutex::new(None);

/// The last one the bar has: sent by `changed`, or read by the page itself (`taskbar_input`).
static LAST: Mutex<Option<InputLang>> = Mutex::new(None);

/// The parts as the indicator writes them: upper case, without spaces around.
fn label(iso639_3: &str, iso3166: &str) -> InputLang {
    InputLang { lang: iso639_3.trim().to_uppercase(), region: iso3166.trim().to_uppercase(), method: None, indicator: false, glyph: None, mode: None }
}

/// One field of locale `name` (NUL ended); empty when Windows has none.
fn info(name: &[u16], kind: u32) -> String {
    let mut buf = [0u16; 16];
    let n = unsafe { GetLocaleInfoEx(PCWSTR(name.as_ptr()), kind, Some(&mut buf)) };
    String::from_utf16_lossy(&buf[..(n.max(1) as usize - 1).min(buf.len())])
}

/// Whether the bar draws anything: the language indicator (two or more keyboard layouts), or the input mode icon of a Chinese,
/// Japanese or Korean layout, whose input methods all share one layout (Microsoft Pinyin, WeChat and the rest are one zh-CN
/// layout, #99). With Japanese alone Windows 11 draws only the mode icon (あ / A), no language indicator.
fn shown(layouts: i32, langid: u32) -> bool {
    layouts >= 2 || (layouts == 1 && cjk(langid))
}

/// A Chinese, Japanese or Korean language id: its input methods have an input mode icon.
fn cjk(langid: u32) -> bool {
    matches!(langid & 0x3ff, LANG_CHINESE | LANG_JAPANESE | LANG_KOREAN)
}

/// The one character Windows' language indicator draws for an input method in place of "JPN" over "JP", as Microsoft's
/// pages on its East Asian input methods show it: Ⓙ for Japanese, 한 for Korean, 拼 for Microsoft Pinyin, ㄅ for Microsoft
/// Bopomofo. None for a plain layout and for other Chinese input methods, which keep the language over the method's short name.
fn glyph(langid: u32, method: Option<&str>) -> Option<&'static str> {
    let method = method?;
    match langid & 0x3ff {
        LANG_JAPANESE => Some("Ⓙ"),
        LANG_KOREAN => Some("한"),
        LANG_CHINESE if method.contains("Pinyin") || method.contains("拼音") => Some("拼"),
        LANG_CHINESE if method.contains("Bopomofo") || method.contains("注音") => Some("ㄅ"),
        _ => None,
    }
}

/// The input mode icon as Windows draws it for `langid`'s input method, from its open status and conversion mode (imm.h):
/// Japanese あ (hiragana), カ (full-width katakana), _ｶ (half-width katakana), Ａ (full-width alphanumeric), _A (half-width
/// alphanumeric) and A while it is off (direct input); Korean 가 (Hangul) or A; Chinese 中 or 英. None for another language.
fn mode_glyph(langid: u32, open: bool, conversion: u32) -> Option<&'static str> {
    let native = conversion & CMODE_NATIVE != 0;
    let full = conversion & CMODE_FULLSHAPE != 0;
    match langid & 0x3ff {
        LANG_JAPANESE if !open => Some("A"),
        LANG_JAPANESE if native && conversion & CMODE_KATAKANA != 0 => Some(if full { "カ" } else { "_ｶ" }),
        LANG_JAPANESE if native => Some("あ"),
        LANG_JAPANESE => Some(if full { "Ａ" } else { "_A" }),
        LANG_KOREAN => Some(if open && native { "가" } else { "A" }),
        LANG_CHINESE => Some(if open && native { "中" } else { "英" }),
        _ => None,
    }
}

/// The window whose input the icons show and a click switches: the one in front, or, while one of Crest's windows is in front (a
/// click on the bar takes the front), the app that was in front before it (tasks.rs). Never one of Crest's own: their IME window
/// answers on Crest's main thread, the WebViews', where a message sent from another thread is taken in the middle of tao's
/// repaint, and tao aborts the app (`flush_paint_messages` assertion, seen in the end-to-end test).
fn target() -> Option<HWND> {
    let own = |h: HWND| {
        let mut pid = 0u32;
        let tid = unsafe { GetWindowThreadProcessId(h, Some(&mut pid)) };
        tid != 0 && pid == std::process::id()
    };
    let front = unsafe { GetForegroundWindow() };
    let w = if !front.is_invalid() && !own(front) { front } else { super::tasks::front_app()? };
    (!w.is_invalid() && unsafe { IsWindow(Some(w)) }.as_bool() && !own(w)).then_some(w)
}

/// The IME window of the focus in `w`'s thread, which takes WM_IME_CONTROL for it; None for one of Crest's own (`target`).
fn ime_window(w: HWND) -> Option<HWND> {
    unsafe {
        let tid = GetWindowThreadProcessId(w, None);
        if tid == 0 {
            return None;
        }
        let mut info = GUITHREADINFO { cbSize: size_of::<GUITHREADINFO>() as u32, ..Default::default() };
        let focus = if GetGUIThreadInfo(tid, &mut info).is_ok() && !info.hwndFocus.is_invalid() { info.hwndFocus } else { w };
        // The IME window is the focus thread's own: another app's, never Crest's.
        let mut pid = 0u32;
        let ime = ImmGetDefaultIMEWnd(focus);
        let ok = !ime.is_invalid() && GetWindowThreadProcessId(ime, Some(&mut pid)) != 0 && pid != std::process::id();
        ok.then_some(ime)
    }
}

/// One `WM_IME_CONTROL` request to `ime`; None when the app does not answer in time.
fn ime_control(ime: HWND, request: usize, value: isize) -> Option<isize> {
    let mut result = 0usize;
    // SMTO_BLOCK: this thread answers no other message while it waits, so nothing comes back into it half way.
    let ok = unsafe { SendMessageTimeoutW(ime, WM_IME_CONTROL, WPARAM(request), LPARAM(value), SMTO_BLOCK | SMTO_ABORTIFHUNG, MODE_WAIT_MS, Some(&mut result)) };
    (ok.0 != 0).then_some(result as isize)
}

/// The open status and conversion mode of the input method in front.
fn ime_state() -> Option<(bool, u32)> {
    let ime = ime_window(target()?)?;
    let open = ime_control(ime, IMC_GETOPENSTATUS, 0)? != 0;
    let conversion = ime_control(ime, IMC_GETCONVERSIONMODE, 0)? as u32;
    Some((open, conversion))
}

/// The input mode icon for `langid` in front now; None for a language without one, or when its IME window does not answer.
fn mode(langid: u32) -> Option<String> {
    if !cjk(langid) {
        return None;
    }
    let (open, conversion) = ime_state()?;
    mode_glyph(langid, open, conversion).map(str::to_owned)
}

/// What a click on the input mode icon asks of the input method in front, as a click on Windows' own: Japanese turns the input
/// method on or off (あ ⇄ A), Korean and Chinese switch between their own letters and English (가 ⇄ A, 中 ⇄ 英). The open
/// status to set, if it changes, and the conversion mode to set, if it changes.
fn toggled(langid: u32, open: bool, conversion: u32) -> (Option<bool>, Option<u32>) {
    match langid & 0x3ff {
        LANG_JAPANESE => (Some(!open), None),
        LANG_KOREAN | LANG_CHINESE if !open => (Some(true), Some(conversion | CMODE_NATIVE)),
        LANG_KOREAN | LANG_CHINESE => (None, Some(conversion ^ CMODE_NATIVE)),
        _ => (None, None),
    }
}

/// Whether TSF's active profile names the input method of the window in front: an input processor, not a keyboard layout, of the
/// same language. TSF answers for the thread that asks, which follows the user's choice unless each app window keeps its own.
fn names_front(kind: u32, profile_lang: u16, front_lang: u32) -> bool {
    kind == TF_PROFILETYPE_INPUTPROCESSOR && u32::from(profile_lang) == front_lang
}

/// The active input method's name as Windows' switcher lists it ("Microsoft Pinyin", "微信输入法"); None for a plain keyboard
/// layout, or another language than `front_lang`. The thread needs COM, which the hook thread and the main thread have.
fn method(front_lang: u32) -> Option<String> {
    unsafe {
        let mgr: ITfInputProcessorProfileMgr = CoCreateInstance(&CLSID_TF_InputProcessorProfiles, None, CLSCTX_INPROC_SERVER).ok()?;
        let mut p = TF_INPUTPROCESSORPROFILE::default();
        mgr.GetActiveProfile(&GUID_TFCAT_TIP_KEYBOARD, &mut p).ok()?;
        if !names_front(p.dwProfileType, p.langid, front_lang) {
            return None;
        }
        let name = mgr.cast::<ITfInputProcessorProfiles>().ok()?.GetLanguageProfileDescription(&p.clsid, p.langid, &p.guidProfile).ok()?;
        Some(name.to_string().trim().to_owned()).filter(|n| !n.is_empty())
    }
}

/// The foreground window's keyboard layout as Windows' indicator writes it: "ITA" over "IT"; None where Windows shows no
/// indicator (`shown`), or when the layout has no locale. Without the input mode, which only the mode thread reads (`poll`): it
/// asks another app's IME window and may wait for it, which neither the main thread (the WebView's) nor the bar's thread may.
pub(crate) fn current() -> Option<InputLang> {
    // The same window as the mode icon's (`target`); Windows' own window in front while none is.
    let front = target().unwrap_or_else(|| unsafe { GetForegroundWindow() });
    let tid = unsafe { GetWindowThreadProcessId(front, None) };
    // The low word is the language id, which is the locale id with the default sort.
    let langid = unsafe { GetKeyboardLayout(tid) }.0 as usize as u32 & 0xffff;
    if !shown(unsafe { GetKeyboardLayoutList(None) }, langid) {
        return None;
    }
    let mut name = [0u16; 85];
    if unsafe { LCIDToLocaleName(langid, Some(&mut name), 0) } == 0 {
        return None;
    }
    let lang = label(&info(&name, LOCALE_SISO639LANGNAME2), &info(&name, LOCALE_SISO3166CTRYNAME));
    if lang.lang.is_empty() {
        return None;
    }
    let method = method(langid);
    let glyph = glyph(langid, method.as_deref()).map(str::to_owned);
    let layouts = unsafe { GetKeyboardLayoutList(None) };
    Some(InputLang { method, glyph, indicator: layouts >= 2, mode: None, ..lang })
}

/// The language id of `target`, 0 without one.
fn front_langid() -> u32 {
    target().map_or(0, langid_of)
}

/// The language id of `w`'s thread's keyboard layout.
fn langid_of(w: HWND) -> u32 {
    let tid = unsafe { GetWindowThreadProcessId(w, None) };
    unsafe { GetKeyboardLayout(tid) }.0 as usize as u32 & 0xffff
}

/// The input mode is read every `MODE_EVERY` on a thread of its own while the bar runs (mod.rs), so a busy app never holds the
/// bar's thread: only while a Chinese, Japanese or Korean layout is in front or the last one sent has a mode icon, and only a
/// new one is sent.
pub(super) fn begin(app: AppHandle) {
    let run = RUN.fetch_add(1, Ordering::SeqCst) + 1;
    // Builder, not spawn: a thread Windows will not start is no reason to end the app (no mode icon then, nothing else).
    let _ = std::thread::Builder::new().name("crest-ime-mode".into()).spawn(move || {
        let mut since = Instant::now();
        let mut gate = Gate::default();
        while RUN.load(Ordering::SeqCst) == run {
            std::thread::sleep(NUDGE_EVERY);
            let nudged = NUDGE.swap(false, Ordering::SeqCst);
            if nudged || since.elapsed() >= MODE_EVERY {
                since = Instant::now();
                poll(&app, Some((&mut gate, nudged)));
            }
        }
    });
}

/// The mode thread reads the mode at once (a new language, the page's first read).
fn nudge() {
    NUDGE.store(true, Ordering::SeqCst);
}

/// The bar's thread ended: the mode thread ends too.
pub(super) fn end() {
    RUN.fetch_add(1, Ordering::SeqCst);
}

/// The last input's stamp and the milliseconds since it (`GetLastInputInfo`, keyboard and mouse); None if Windows does not say.
fn last_input() -> Option<(u32, u32)> {
    let mut info = LASTINPUTINFO { cbSize: size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
    if !unsafe { GetLastInputInfo(&mut info) }.as_bool() {
        return None;
    }
    // The stamp is the low 32 bits of the tick count, so the gap is taken modulo 2^32 (idle.rs).
    let idle = (unsafe { GetTickCount64() } as u32).wrapping_sub(info.dwTime);
    Some((info.dwTime, idle))
}

/// The input mode read again, sent to the primary bar when it is another than the last. From the mode thread, `gate` holds its
/// memory and whether it was nudged: the input method is asked only when input_gate.rs lets it (input quiet, something new), so
/// no message reaches it while the user types. Without one (just after a click's switch, `taskbar_ime_toggle`) it is asked at once.
fn poll(app: &AppHandle, gate: Option<(&mut Gate, bool)>) {
    let has_mode = LAST.lock().unwrap_or_else(|e| e.into_inner()).as_ref().is_some_and(|l| l.mode.is_some());
    let front = target();
    let langid = front.map_or(0, langid_of);
    // Another language than the bar was last told (`changed`): the bar's thread reads it again, once per change.
    if SEEN_LANG.swap(langid, Ordering::SeqCst) != langid {
        super::language();
    }
    if !has_mode && !cjk(langid) {
        return;
    }
    let now = match gate {
        // No input method that has a mode: nothing is asked, the icon goes at once.
        _ if !cjk(langid) => None,
        Some((gate, nudged)) => {
            // Without the last input's time it is never known to be quiet: nothing is asked.
            let Some((stamp, idle)) = last_input() else { return };
            gate.saw(stamp, front.map_or(0, |w| w.0 as isize), nudged);
            let tick = unsafe { GetTickCount64() };
            if !gate.may_read(idle, tick) {
                return;
            }
            let now = mode(langid);
            gate.read(now.is_some(), tick);
            now
        }
        None => mode(langid),
    };
    // The lock is let go before the bar hears it, so no other reader waits on the page.
    let send = {
        let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
        match last.as_mut() {
            Some(l) if l.mode != now => {
                l.mode = now;
                Some(l.clone())
            }
            _ => None,
        }
    };
    if let Some(l) = send {
        let _ = app.emit_to(bar::LABEL, "taskbar://input", Some(l));
    }
}

/// Whether a click at `now` may switch: none under way, and the last began `TOGGLE_GAP` or more before.
fn may_toggle(busy: bool, last: Option<Instant>, now: Instant) -> bool {
    !busy && last.is_none_or(|at| now.saturating_duration_since(at) >= TOGGLE_GAP)
}

/// A click on the input mode icon (`toggled`): the input method in front switches, and the bar reads the new mode a moment
/// after. The work is done on a thread of its own, never on the main thread, which runs the WebView: asking another app's IME
/// window waits for that app, and the main thread must not answer messages half way through a command. A click while one is
/// under way, or within `TOGGLE_GAP` of the last, does nothing; one that cannot read the input method changes nothing.
#[tauri::command]
pub fn taskbar_ime_toggle(app: AppHandle) {
    super::trace::note("taskbar_ime_toggle");
    {
        let mut at = TOGGLED_AT.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        if !may_toggle(TOGGLING.load(Ordering::SeqCst), *at, now) {
            return;
        }
        *at = Some(now);
        TOGGLING.store(true, Ordering::SeqCst);
    }
    let spawned = std::thread::Builder::new().name("crest-ime-toggle".into()).spawn(move || {
        if let Some(w) = toggle() {
            give_back(&app, w);
        }
        std::thread::sleep(TOGGLE_SETTLE);
        poll(&app, None);
        TOGGLING.store(false, Ordering::SeqCst);
    });
    if spawned.is_err() {
        TOGGLING.store(false, Ordering::SeqCst);
    }
}

/// The pointer came onto (`over`) or left the bar's input button. While it is on it, the bar is a window that a click does not make
/// the foreground window (tao's focusable flag, WS_EX_NOACTIVATE), as Windows' own icons in the tray: the keyboard stays with the
/// app in front, whose input method a click switches (`taskbar_ime_toggle`) or whose switcher it opens. It is also what kept
/// Crest alive: the click that made the bar the foreground window had Windows send it WM_ACTIVATE from another thread, its
/// default handling loaded the input method into Crest's thread through Windows' text services, and those ran a message loop of
/// their own in the middle of tao's repaint, which aborted the app (end-to-end test run 16, Crest's record of its messages).
#[tauri::command]
pub fn taskbar_ime_hover(window: tauri::WebviewWindow, over: bool) -> Result<(), String> {
    bar::from_bar(&window)?;
    super::trace::note(&format!("taskbar_ime_hover {over}"));
    window.set_focusable(!over).map_err(|e| e.to_string())
}

/// The switch itself: the open status and conversion mode read, and only what `toggled` names written. Nothing is written
/// unless both reads answered, so a busy or missing input method is left as it was.
fn toggle() -> Option<HWND> {
    // One window for the language, the IME and the keyboard given back (`taskbar_ime_toggle`).
    let w = target()?;
    let langid = langid_of(w);
    if !cjk(langid) {
        return None;
    }
    // Never Crest's own IME window (`target`).
    let ime = ime_window(w)?;
    let open = ime_control(ime, IMC_GETOPENSTATUS, 0)?;
    let conversion = ime_control(ime, IMC_GETCONVERSIONMODE, 0)?;
    let (set_open, set_conversion) = toggled(langid, open != 0, conversion as u32);
    super::trace::note(&format!("toggle {:?} ime {:?} open {open} conv {conversion:#x} -> {set_open:?} {set_conversion:?}", w.0, ime.0));
    if let Some(o) = set_open {
        ime_control(ime, IMC_SETOPENSTATUS, o as isize)?;
    }
    if let Some(c) = set_conversion {
        let _ = ime_control(ime, IMC_SETCONVERSIONMODE, c as isize);
    }
    Some(w)
}

/// After a switch, the keyboard goes back to the app switched, as after a click on Windows' own icon, so typing goes on there:
/// only while one of Crest's windows still has it (the click took it), never from an app the user went to meanwhile. Done on
/// the main thread, inside tao's event handler: from this thread, the change of front reached Crest's windows as messages sent
/// from another thread, which Windows' IME code answered with a message loop of its own in the middle of tao's repaint, and tao
/// aborted the app (end-to-end test run 11, call stack through DefWindowProcW and msctf into the flush_paint_messages assertion).
/// Inside the handler tao holds back such a repaint instead.
fn give_back(app: &AppHandle, w: HWND) {
    let w = w.0 as isize;
    let _ = app.run_on_main_thread(move || {
        let w = HWND(w as _);
        let mut pid = 0u32;
        let front = unsafe { GetForegroundWindow() };
        let tid = if front.is_invalid() { 0 } else { unsafe { GetWindowThreadProcessId(front, Some(&mut pid)) } };
        if tid != 0 && pid == std::process::id() && unsafe { IsWindow(Some(w)) }.as_bool() {
            super::trace::note("give_back SetForegroundWindow");
            let done = unsafe { SetForegroundWindow(w) }.as_bool();
            super::trace::note(&format!("give_back done {done}"));
        } else {
            super::trace::note(&format!("give_back skipped, front {:?} pid {pid}", front.0));
        }
    });
}

/// One row of the input language picker (`taskbar_ime_layouts`), as Windows' own list by the tray shows it: the language's name
/// ("日本語"), the input method or layout under it ("Microsoft IME", "US"), the mark it draws (Ⓙ, 한, else the language over the
/// region), and whether it is the one in front. `key` names the keyboard layout a choice asks for (`taskbar_ime_select`).
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ImeLayout {
    key: String,
    name: String,
    method: Option<String>,
    lang: String,
    region: String,
    glyph: Option<String>,
    active: bool,
}

/// The keyboard layouts Windows has loaded for the user: the only ones a choice may ask for (`input_pick::chosen`).
fn installed() -> Vec<usize> {
    let n = unsafe { GetKeyboardLayoutList(None) }.max(0) as usize;
    let mut list = vec![HKL::default(); n];
    let got = unsafe { GetKeyboardLayoutList(Some(&mut list)) }.max(0) as usize;
    list.truncate(got);
    list.iter().map(|h| h.0 as usize).collect()
}

/// A locale's name ("ja-JP", NUL ended) for language id `langid`; None without one.
fn locale_of(langid: u16) -> Option<Vec<u16>> {
    let mut name = [0u16; 85];
    let n = unsafe { LCIDToLocaleName(u32::from(langid), Some(&mut name), 0) };
    (n > 0).then(|| name[..n as usize].to_vec())
}

/// A longer field of locale `name` than `info` takes: a language's name in Windows' own language ("日本語", "英語 (米国)").
fn info_long(name: &[u16], kind: u32) -> String {
    let mut buf = [0u16; 128];
    let n = unsafe { GetLocaleInfoEx(PCWSTR(name.as_ptr()), kind, Some(&mut buf)) };
    String::from_utf16_lossy(&buf[..(n.max(1) as usize - 1).min(buf.len())])
}

/// A string value from the registry, the text a resource reference in it names ("@%SystemRoot%\system32\input.dll,-5000")
/// read out; None when there is none.
fn reg_text(root: HKEY, key: &str, value: &str) -> Option<String> {
    let key = HSTRING::from(key);
    let value = HSTRING::from(value);
    let mut buf = [0u16; 260];
    let mut size = (buf.len() * 2) as u32;
    let ok = unsafe { RegGetValueW(root, &key, &value, RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr().cast()), Some(&mut size)) };
    if ok.is_err() {
        return None;
    }
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    let text = String::from_utf16_lossy(&buf[..len]);
    if text.starts_with('@') {
        let mut out = [0u16; 260];
        unsafe { SHLoadIndirectString(PCWSTR(buf.as_ptr()), &mut out, None) }.ok()?;
        let len = out.iter().position(|&c| c == 0).unwrap_or(out.len());
        return Some(String::from_utf16_lossy(&out[..len])).filter(|t| !t.is_empty());
    }
    Some(text).filter(|t| !t.is_empty())
}

/// A plain keyboard layout's name as Windows lists it ("US", "Japanese"), from its registry entry; None where Crest does not know it.
fn layout_name(hkl: usize) -> Option<String> {
    let key = format!(r"SYSTEM\CurrentControlSet\Control\Keyboard Layouts\{}", input_pick::klid(hkl)?);
    reg_text(HKEY_LOCAL_MACHINE, &key, "Layout Display Name").or_else(|| reg_text(HKEY_LOCAL_MACHINE, &key, "Layout Text"))
}

/// The user's languages in the order of Windows' Language settings ("ko", "ja", "en-US"): the order Windows' own list follows.
fn user_languages() -> Vec<String> {
    let key = HSTRING::from(r"Control Panel\International\User Profile");
    let value = HSTRING::from("Languages");
    let mut size = 0u32;
    if unsafe { RegGetValueW(HKEY_CURRENT_USER, &key, &value, RRF_RT_REG_MULTI_SZ, None, None, Some(&mut size)) }.is_err() || size == 0 {
        return Vec::new();
    }
    let mut buf = vec![0u16; (size as usize).div_ceil(2) + 1];
    let mut size = (buf.len() * 2) as u32;
    if unsafe { RegGetValueW(HKEY_CURRENT_USER, &key, &value, RRF_RT_REG_MULTI_SZ, None, Some(buf.as_mut_ptr().cast()), Some(&mut size)) }.is_err() {
        return Vec::new();
    }
    buf.split(|&c| c == 0).filter(|s| !s.is_empty()).map(String::from_utf16_lossy).collect()
}

/// Every keyboard input profile Windows has for the user (text services' `EnumProfiles`), with the input method's name where it is
/// one. Read here, on the thread that asks: the profile manager reads Windows' list and loads no input method into it.
fn profiles() -> Vec<(Profile, Option<String>)> {
    unsafe {
        let Ok(mgr) = CoCreateInstance::<_, ITfInputProcessorProfileMgr>(&CLSID_TF_InputProcessorProfiles, None, CLSCTX_INPROC_SERVER) else {
            return Vec::new();
        };
        let Ok(list) = mgr.EnumProfiles(0) else { return Vec::new() };
        let names = mgr.cast::<ITfInputProcessorProfiles>().ok();
        let mut out = Vec::new();
        // At most 256 profiles: a list that never ends is no reason to hang.
        for _ in 0..32 {
            let mut batch = [TF_INPUTPROCESSORPROFILE::default(); 8];
            let mut got = 0u32;
            if list.Next(&mut batch, &mut got).is_err() || got == 0 {
                break;
            }
            for p in &batch[..(got as usize).min(batch.len())] {
                if p.catid != GUID_TFCAT_TIP_KEYBOARD {
                    continue;
                }
                let method = p.dwProfileType == TF_PROFILETYPE_INPUTPROCESSOR;
                let name = if method {
                    names.as_ref().and_then(|n| n.GetLanguageProfileDescription(&p.clsid, p.langid, &p.guidProfile).ok()).map(|b| b.to_string().trim().to_owned())
                } else {
                    None
                };
                let profile = Profile {
                    hkl: p.hkl.0 as usize,
                    langid: p.langid,
                    method,
                    enabled: p.dwFlags & TF_IPP_FLAG_ENABLED != 0,
                    substituted: p.dwFlags & TF_IPP_FLAG_SUBSTITUTEDBYINPUTPROCESSOR != 0,
                };
                out.push((profile, name.filter(|n| !n.is_empty())));
            }
            if (got as usize) < batch.len() {
                break;
            }
        }
        out
    }
}

/// The picker's rows (`input_pick`), from the profiles and layouts Windows has; the loaded layouts alone when text services give
/// no list.
fn layouts() -> Vec<ImeLayout> {
    let installed = installed();
    let mut all = profiles();
    if all.iter().all(|(p, _)| !p.enabled) {
        all = installed.iter().map(|&h| (Profile { hkl: h, langid: (h & 0xffff) as u16, method: false, enabled: true, substituted: false }, None)).collect();
    }
    let rows: Vec<(Profile, Option<String>, usize)> = input_pick::listed(&all.iter().map(|(p, _)| p.clone()).collect::<Vec<_>>(), &installed)
        .into_iter()
        .map(|(i, hkl)| (all[i].0.clone(), all[i].1.clone(), hkl))
        .collect();
    let langs = user_languages();
    let locale = |langid: u16| locale_of(langid).map(|n| String::from_utf16_lossy(&n[..n.len().saturating_sub(1)])).unwrap_or_default();
    let rows = input_pick::ordered(rows, |(p, _, _)| locale(p.langid), &langs);
    let names: Vec<(String, String)> = rows
        .iter()
        .map(|(p, _, _)| match locale_of(p.langid) {
            Some(n) => (info_long(&n, LOCALE_SLOCALIZEDLANGUAGENAME), info_long(&n, LOCALE_SLOCALIZEDDISPLAYNAME)),
            None => (String::new(), String::new()),
        })
        .collect();
    let langids: Vec<u16> = rows.iter().map(|(p, _, _)| p.langid).collect();
    let shown = input_pick::row_names(&names, &langids);
    let front = target().unwrap_or_else(|| unsafe { GetForegroundWindow() });
    let front_hkl = unsafe { GetKeyboardLayout(GetWindowThreadProcessId(front, None)) }.0 as usize;
    let active = input_pick::active(&rows.iter().map(|(p, _, h)| (p.langid, *h)).collect::<Vec<_>>(), front_hkl);
    rows.into_iter()
        .zip(shown)
        .enumerate()
        .map(|(i, ((p, method, hkl), name))| {
            let iso = locale_of(p.langid).map(|n| label(&info(&n, LOCALE_SISO639LANGNAME2), &info(&n, LOCALE_SISO3166CTRYNAME)));
            let (lang, region) = iso.map(|l| (l.lang, l.region)).unwrap_or_default();
            let glyph = if p.method { glyph(u32::from(p.langid), method.as_deref()).map(str::to_owned) } else { None };
            let method = if p.method { method } else { layout_name(hkl) };
            ImeLayout { key: input_pick::key_of(hkl), name: if name.is_empty() { lang.clone() } else { name }, method, lang, region, glyph, active: active == Some(i) }
        })
        .collect()
}

/// The rows of the bar's input language picker, opened by a click on the language indicator in place of Windows' switcher.
#[tauri::command]
pub fn taskbar_ime_layouts() -> Vec<ImeLayout> {
    super::trace::note("taskbar_ime_layouts");
    layouts()
}

/// A choice in the picker: the app in front (`target`, never one of Crest's own) is asked for that keyboard layout, as Windows'
/// own list asks it, by `WM_INPUTLANGCHANGEREQUEST` posted to its focused window, which its default handling turns into the
/// switch. Posted, not sent: Crest waits on no app, and nothing comes back into Crest's threads. Only a layout Windows has loaded
/// (`input_pick::chosen`). "no-window" without an app in front, "refused" when Windows does not take the message (an app run as
/// administrator).
#[tauri::command]
pub fn taskbar_ime_select(key: String) -> Result<(), String> {
    super::trace::note(&format!("taskbar_ime_select {key}"));
    let hkl = input_pick::chosen(&key, &installed()).ok_or("unknown")?;
    let w = target().ok_or("no-window")?;
    let tid = unsafe { GetWindowThreadProcessId(w, None) };
    let mut info = GUITHREADINFO { cbSize: size_of::<GUITHREADINFO>() as u32, ..Default::default() };
    let focus = if tid != 0 && unsafe { GetGUIThreadInfo(tid, &mut info) }.is_ok() && !info.hwndFocus.is_invalid() { info.hwndFocus } else { w };
    unsafe { PostMessageW(Some(focus), WM_INPUTLANGCHANGEREQUEST, WPARAM(0), LPARAM(hkl as isize)) }.map_err(|_| "refused")?;
    // The bar hears the new language from the mode thread's next look (`poll`).
    nudge();
    Ok(())
}

/// The input language for the bar's page as it starts; it follows `taskbar://input` after.
#[tauri::command]
pub fn taskbar_input() -> Option<InputLang> {
    let now = {
        let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
        SEEN_LANG.store(front_langid(), Ordering::SeqCst);
        let now = carried(current(), last.as_ref());
        *last = now.clone();
        now
    };
    nudge();
    now
}

/// A new reading of the language with the mode icon of the last one kept while the language is the same, until the mode thread
/// reads it again (`nudge`): the icon does not blink out for a moment each time the front changes.
fn carried(now: Option<InputLang>, last: Option<&InputLang>) -> Option<InputLang> {
    now.map(|n| match last {
        Some(l) if l.lang == n.lang && l.region == n.region => InputLang { mode: l.mode.clone(), ..n },
        _ => n,
    })
}

/// The front or the layout changed (tasks.rs): the primary bar hears the input language when it is another. Only the primary
/// bar draws it, as Windows draws it by the main taskbar's tray.
pub(super) fn changed(app: &AppHandle) {
    SEEN_LANG.store(front_langid(), Ordering::SeqCst);
    let read = current();
    let send = {
        let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
        let now = carried(read, last.as_ref());
        (*last != now).then(|| {
            *last = now.clone();
            now
        })
    };
    nudge();
    if let Some(now) = send {
        let _ = app.emit_to(bar::LABEL, "taskbar://input", now);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_label_is_upper_case_and_trimmed() {
        let plain = |lang: &str, region: &str| InputLang { lang: lang.into(), region: region.into(), method: None, indicator: false, glyph: None, mode: None };
        assert_eq!(label("ita", "it"), plain("ITA", "IT"));
        assert_eq!(label(" eng ", "gb"), plain("ENG", "GB"));
    }

    #[test]
    fn shown_with_two_layouts_or_with_a_chinese_japanese_or_korean_one() {
        // Italian alone: Windows shows no indicator; with English as well, it does.
        assert!(!shown(1, 0x0410));
        assert!(shown(2, 0x0410));
        // Every Chinese input method shares one layout (#99): Windows still shows its indicator, as for Japanese and Korean.
        for langid in [0x0804, 0x0404, 0x0c04, 0x0411, 0x0412] {
            assert!(shown(1, langid), "{langid:#06x}");
        }
        assert!(!shown(0, 0x0409));
    }

    #[test]
    fn empty_parts_give_empty_strings() {
        assert_eq!(label("", "").lang, "");
        assert_eq!(label("", "").region, "");
    }

    #[test]
    fn the_mode_icon_follows_windows() {
        // Japanese: off is A; on, by the conversion mode.
        assert_eq!(mode_glyph(0x0411, false, 0x19), Some("A"));
        assert_eq!(mode_glyph(0x0411, true, CMODE_NATIVE | CMODE_FULLSHAPE), Some("あ"));
        assert_eq!(mode_glyph(0x0411, true, CMODE_NATIVE | CMODE_KATAKANA | CMODE_FULLSHAPE), Some("カ"));
        assert_eq!(mode_glyph(0x0411, true, CMODE_NATIVE | CMODE_KATAKANA), Some("_ｶ"));
        assert_eq!(mode_glyph(0x0411, true, CMODE_FULLSHAPE), Some("Ａ"));
        assert_eq!(mode_glyph(0x0411, true, 0), Some("_A"));
        // Korean and Chinese: their letters or English.
        assert_eq!(mode_glyph(0x0412, true, CMODE_NATIVE), Some("가"));
        assert_eq!(mode_glyph(0x0412, true, 0), Some("A"));
        assert_eq!(mode_glyph(0x0412, false, CMODE_NATIVE), Some("A"));
        assert_eq!(mode_glyph(0x0804, true, CMODE_NATIVE), Some("中"));
        assert_eq!(mode_glyph(0x0404, true, 0), Some("英"));
        assert_eq!(mode_glyph(0x0409, true, CMODE_NATIVE), None);
    }

    #[test]
    fn a_click_switches_as_windows_does() {
        assert_eq!(toggled(0x0411, true, 0x19), (Some(false), None));
        assert_eq!(toggled(0x0411, false, 0x19), (Some(true), None));
        assert_eq!(toggled(0x0412, true, CMODE_NATIVE), (None, Some(0)));
        assert_eq!(toggled(0x0412, true, 0), (None, Some(CMODE_NATIVE)));
        assert_eq!(toggled(0x0412, false, 0), (Some(true), Some(CMODE_NATIVE)));
        assert_eq!(toggled(0x0804, true, CMODE_NATIVE | CMODE_FULLSHAPE), (None, Some(CMODE_FULLSHAPE)));
        assert_eq!(toggled(0x0409, true, 0), (None, None));
    }

    #[test]
    fn clicks_close_together_switch_once() {
        let t0 = Instant::now();
        assert!(may_toggle(false, None, t0));
        assert!(!may_toggle(true, None, t0));
        assert!(!may_toggle(false, Some(t0), t0 + Duration::from_millis(100)));
        assert!(may_toggle(false, Some(t0), t0 + TOGGLE_GAP));
        // A clock that went back is no reason to switch twice.
        assert!(!may_toggle(false, Some(t0 + Duration::from_secs(1)), t0));
    }

    #[test]
    fn the_mode_icon_stays_while_the_language_does() {
        let with = |lang: &str, mode: Option<&str>| InputLang { mode: mode.map(str::to_owned), ..label(lang, "jp") };
        // Same language: the last mode stays until the mode thread reads it again.
        assert_eq!(carried(Some(with("jpn", None)), Some(&with("jpn", Some("あ")))), Some(with("jpn", Some("あ"))));
        // Another language: no mode until it is read.
        assert_eq!(carried(Some(with("kor", None)), Some(&with("jpn", Some("あ")))), Some(with("kor", None)));
        assert_eq!(carried(None, Some(&with("jpn", Some("あ")))), None);
        assert_eq!(carried(Some(with("jpn", None)), None), Some(with("jpn", None)));
    }

    #[test]
    fn an_input_method_has_its_glyph() {
        assert_eq!(glyph(0x0411, Some("Microsoft IME")), Some("Ⓙ"));
        assert_eq!(glyph(0x0412, Some("Microsoft IME")), Some("한"));
        assert_eq!(glyph(0x0804, Some("Microsoft Pinyin")), Some("拼"));
        assert_eq!(glyph(0x0804, Some("微软拼音")), Some("拼"));
        assert_eq!(glyph(0x0404, Some("Microsoft Bopomofo")), Some("ㄅ"));
        assert_eq!(glyph(0x0804, Some("微信输入法")), None);
        assert_eq!(glyph(0x0411, None), None);
    }

    #[test]
    fn a_locale_gives_its_iso_names() {
        let name: Vec<u16> = "it-IT\0".encode_utf16().collect();
        assert_eq!(label(&info(&name, LOCALE_SISO639LANGNAME2), &info(&name, LOCALE_SISO3166CTRYNAME)), label("ita", "it"));
    }

    #[test]
    fn only_an_input_processor_of_the_front_language_is_named() {
        use windows::Win32::UI::TextServices::TF_PROFILETYPE_KEYBOARDLAYOUT;
        assert!(names_front(TF_PROFILETYPE_INPUTPROCESSOR, 0x0804, 0x0804));
        // A plain layout has no input method of its own; a Chinese one while the front types English belongs to another thread.
        assert!(!names_front(TF_PROFILETYPE_KEYBOARDLAYOUT, 0x0809, 0x0809));
        assert!(!names_front(TF_PROFILETYPE_INPUTPROCESSOR, 0x0804, 0x0409));
    }

    #[test]
    fn tsf_answers_on_this_pc() {
        use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
        let _ = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
        let langid = unsafe { GetKeyboardLayout(0) }.0 as usize as u32 & 0xffff;
        // Whatever this PC has: a keyboard layout gives None, an input method its name. It must not fail either way.
        let mut p = TF_INPUTPROCESSORPROFILE::default();
        let active = unsafe { CoCreateInstance::<_, ITfInputProcessorProfileMgr>(&CLSID_TF_InputProcessorProfiles, None, CLSCTX_INPROC_SERVER) }
            .and_then(|mgr| unsafe { mgr.GetActiveProfile(&GUID_TFCAT_TIP_KEYBOARD, &mut p) });
        println!("langid {langid:#06x}: {active:?}, type {} lang {:#06x}, method {:?}", p.dwProfileType, p.langid, method(langid));
    }
}
