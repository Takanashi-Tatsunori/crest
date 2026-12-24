//! The bar's input language (Windows only), drawn as Windows 11's own two items by the tray: the language indicator ("ENG" over
//! "US", or the input method's glyph: Ⓙ, 한, 拼, ㄅ), shown only with two or more keyboard layouts, and the input mode icon of
//! a Chinese, Japanese or Korean input method (あ / カ / Ａ / _ｶ / _A / A, 가 / A, 中 / 英), shown whenever one is in front.
//! The language is read again when the front changes and on the shell hook's `HSHELL_LANGUAGE` (tasks.rs). The mode has no
//! event outside the app that types, so while an input method is in front it is read every `MODE_EVERY` (`begin`) from the
//! focused window's IME window (`WM_IME_CONTROL`), and sent only when it changed.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use windows::core::{Interface, PCWSTR};
use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows::Win32::Globalization::{GetLocaleInfoEx, LCIDToLocaleName, LOCALE_SISO3166CTRYNAME, LOCALE_SISO639LANGNAME2};
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};
use windows::Win32::UI::Input::Ime::ImmGetDefaultIMEWnd;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyboardLayout, GetKeyboardLayoutList};
use windows::Win32::UI::TextServices::{
    CLSID_TF_InputProcessorProfiles, ITfInputProcessorProfileMgr, ITfInputProcessorProfiles, GUID_TFCAT_TIP_KEYBOARD, TF_INPUTPROCESSORPROFILE,
    TF_PROFILETYPE_INPUTPROCESSOR,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, GetGUIThreadInfo, GetWindowThreadProcessId, SendMessageTimeoutW, GUITHREADINFO, SMTO_ABORTIFHUNG, WM_IME_CONTROL,
};

use super::bar;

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

/// How often the input mode is read while a Chinese, Japanese or Korean input method is in front.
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

/// The IME window of the window that has the keyboard in front (the front window's when its thread names none), which answers
/// `WM_IME_CONTROL` for that thread's input context. None without one.
fn ime_window() -> Option<HWND> {
    unsafe {
        let front = GetForegroundWindow();
        if front.is_invalid() {
            return None;
        }
        let tid = GetWindowThreadProcessId(front, None);
        let mut info = GUITHREADINFO { cbSize: size_of::<GUITHREADINFO>() as u32, ..Default::default() };
        let focus = if GetGUIThreadInfo(tid, &mut info).is_ok() && !info.hwndFocus.is_invalid() { info.hwndFocus } else { front };
        let ime = ImmGetDefaultIMEWnd(focus);
        (!ime.is_invalid()).then_some(ime)
    }
}

/// One `WM_IME_CONTROL` request to `ime`; None when the app does not answer in time.
fn ime_control(ime: HWND, request: usize, value: isize) -> Option<isize> {
    let mut result = 0usize;
    let ok = unsafe { SendMessageTimeoutW(ime, WM_IME_CONTROL, WPARAM(request), LPARAM(value), SMTO_ABORTIFHUNG, MODE_WAIT_MS, Some(&mut result)) };
    (ok.0 != 0).then_some(result as isize)
}

/// The open status and conversion mode of the input method in front.
fn ime_state() -> Option<(bool, u32)> {
    let ime = ime_window()?;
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
/// indicator (`shown`), or when the layout has no locale.
pub(crate) fn current() -> Option<InputLang> {
    let tid = unsafe { GetWindowThreadProcessId(GetForegroundWindow(), None) };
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
    Some(InputLang { method, glyph, indicator: layouts >= 2, mode: mode(langid), ..lang })
}

/// The language id of the window in front.
fn front_langid() -> u32 {
    let tid = unsafe { GetWindowThreadProcessId(GetForegroundWindow(), None) };
    unsafe { GetKeyboardLayout(tid) }.0 as usize as u32 & 0xffff
}

/// The input mode is read every `MODE_EVERY` on a thread of its own while the bar runs (mod.rs), so a busy app never holds the
/// bar's thread: only while a Chinese, Japanese or Korean layout is in front or the last one sent has a mode icon, and only a
/// new one is sent.
pub(super) fn begin(app: AppHandle) {
    let run = RUN.fetch_add(1, Ordering::SeqCst) + 1;
    std::thread::spawn(move || {
        while RUN.load(Ordering::SeqCst) == run {
            std::thread::sleep(MODE_EVERY);
            poll(&app);
        }
    });
}

/// The bar's thread ended: the mode thread ends too.
pub(super) fn end() {
    RUN.fetch_add(1, Ordering::SeqCst);
}

/// The input mode read again, sent to the primary bar when it is another than the last.
fn poll(app: &AppHandle) {
    let has_mode = LAST.lock().unwrap_or_else(|e| e.into_inner()).as_ref().is_some_and(|l| l.mode.is_some());
    let langid = front_langid();
    if !has_mode && !cjk(langid) {
        return;
    }
    let now = mode(langid);
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(l) = last.as_mut() {
        if l.mode != now {
            l.mode = now;
            let _ = app.emit_to(bar::LABEL, "taskbar://input", last.clone());
        }
    }
}

/// A click on the input mode icon (`toggled`): the input method in front switches, and the bar hears the new mode at once.
#[tauri::command]
pub fn taskbar_ime_toggle(app: AppHandle) -> Result<(), String> {
    let langid = front_langid();
    let ime = ime_window().ok_or("none")?;
    let open = ime_control(ime, IMC_GETOPENSTATUS, 0).ok_or("busy")? != 0;
    let conversion = ime_control(ime, IMC_GETCONVERSIONMODE, 0).ok_or("busy")? as u32;
    let (set_open, set_conversion) = toggled(langid, open, conversion);
    if let Some(o) = set_open {
        ime_control(ime, IMC_SETOPENSTATUS, o as isize).ok_or("busy")?;
    }
    if let Some(c) = set_conversion {
        ime_control(ime, IMC_SETCONVERSIONMODE, c as isize).ok_or("busy")?;
    }
    // The language too: a click that toggles a Korean or Chinese method may change nothing else, and LAST must hold a mode.
    changed(&app);
    Ok(())
}

/// The input language for the bar's page as it starts; it follows `taskbar://input` after.
#[tauri::command]
pub fn taskbar_input() -> Option<InputLang> {
    let now = current();
    *LAST.lock().unwrap_or_else(|e| e.into_inner()) = now.clone();
    now
}

/// The front or the layout changed (tasks.rs): the primary bar hears the input language when it is another. Only the primary
/// bar draws it, as Windows draws it by the main taskbar's tray.
pub(super) fn changed(app: &AppHandle) {
    let now = current();
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    if *last != now {
        *last = now.clone();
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
