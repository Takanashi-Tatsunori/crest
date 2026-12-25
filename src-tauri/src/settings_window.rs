//! The settings window (`settings` in tauri.conf.json, page settings.html): Crest's settings in a window of their own,
//! apart from the notch. There is one at a time. Its page asks for the section to open on when it loads
//! (settings_window_section) and hears of later ones on "settings://section"; the other windows learn about open/closed
//! via "settings-window://open", and so does its page, which drops its React tree on a close. A close hides the window
//! and destroys it only after KEEP_HIDDEN, so an open soon after shows it again without a new WebView and page.
//!
//! Async on purpose: creating a window from a sync command deadlocks on Windows.

use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::window::Color;
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalRect, WebviewWindowBuilder, WindowEvent};

const LABEL: &str = "settings";
const EVENT: &str = "settings-window://open";
/// The window's size in tauri.conf.json, in logical pixels.
const SIZE: (f64, f64) = (820.0, 600.0);

/// Held while a window is being built, so a second click does not build a second one.
static OPENING: AtomicBool = AtomicBool::new(false);
/// The section the page opens on.
static PENDING: Mutex<Option<String>> = Mutex::new(None);
/// The text the page's search opens with (the bar's search), apart from the section, which must stay a plain id.
static PENDING_QUERY: Mutex<Option<String>> = Mutex::new(None);
/// The window has the keyboard. Read by the hit-test poll (lib.rs), which must not ask the main thread.
static FOCUSED: AtomicBool = AtomicBool::new(false);
/// The theme's background, from the notch, so a new window opens in it instead of tauri.conf.json's black.
static BACKGROUND: Mutex<Option<[u8; 3]>> = Mutex::new(None);
/// How long a closed window stays hidden before it is destroyed. Its page keeps its scripts, not its React tree.
const KEEP_HIDDEN: Duration = Duration::from_secs(180);
static KEPT: Kept = Kept::new();
/// The window's handle while it exists, 0 otherwise: the bar lists this one of Crest's windows like an app's (taskbar/tasks.rs).
static HANDLE: AtomicIsize = AtomicIsize::new(0);

/// The settings window's handle, 0 when there is none.
pub(crate) fn handle() -> isize {
    HANDLE.load(Ordering::Relaxed)
}

/// The page has loaded and listens. A close before that destroys the window: the page would miss it and draw while hidden.
static LOADED: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Copy, Debug, PartialEq)]
enum Life {
    /// On screen, or there is no window.
    Open,
    /// Hidden in place of closed, by the close with this number.
    Hidden(u64),
    /// Hidden for KEEP_HIDDEN, now being destroyed: an open builds a new window.
    Going,
}

/// The window's life and the number of its last close, under one lock: an open and the destroy a close planned never both take it.
struct Kept(Mutex<(Life, u64)>);

impl Kept {
    const fn new() -> Self {
        Self(Mutex::new((Life::Open, 0)))
    }

    /// A close: its number, for the destroy it plans, or None when the window was closed already.
    fn hide(&self) -> Option<u64> {
        let mut kept = self.0.lock().unwrap();
        if kept.0 != Life::Open {
            return None;
        }
        let close = kept.1 + 1;
        *kept = (Life::Hidden(close), close);
        Some(close)
    }

    /// An open, which takes a hidden window back from its destroy, but not one already going. What it was.
    fn show(&self) -> Life {
        let mut kept = self.0.lock().unwrap();
        let was = kept.0;
        if was != Life::Going {
            kept.0 = Life::Open;
        }
        was
    }

    /// Takes the window for its destroy, if it is still hidden since `close`.
    fn expire(&self, close: u64) -> bool {
        let mut kept = self.0.lock().unwrap();
        let due = kept.0 == Life::Hidden(close);
        if due {
            kept.0 = Life::Going;
        }
        due
    }

    /// The window is gone. True when it was hidden: its close was announced then.
    fn destroyed(&self) -> bool {
        std::mem::replace(&mut self.0.lock().unwrap().0, Life::Open) != Life::Open
    }
}

#[tauri::command]
pub async fn settings_window_open(section: Option<String>, query: Option<String>, app: AppHandle) -> Result<(), String> {
    // The notch closing behind the window must not hand the keyboard to another app over it.
    crate::forget_focus(&app);
    let section = section.filter(|s| section_ok(s));
    let query = query.as_deref().and_then(query_ok);
    if !begin_open(&OPENING) {
        // A build is running: its page takes the section and the search when it loads.
        if section.is_some() {
            *PENDING.lock().unwrap() = section;
        }
        if query.is_some() {
            *PENDING_QUERY.lock().unwrap() = query;
        }
        return Ok(());
    }
    let _opening = Opening;
    let was = KEPT.show();
    if let Some(window) = app.get_webview_window(LABEL).filter(|_| was != Life::Going) {
        let reopened = was != Life::Open;
        // Hidden since a close: where and as large as a new window would open.
        if reopened {
            if let Some((position, size)) = spot(&app) {
                let _ = window.set_size(size);
                let _ = window.set_position(position);
            }
        }
        let _ = window.unminimize();
        window.show().map_err(|e| e.to_string())?;
        let _ = window.set_focus();
        if let Some(section) = section {
            let _ = app.emit_to(LABEL, "settings://section", section);
        }
        if let Some(query) = query {
            let _ = app.emit_to(LABEL, "settings://query", query);
        }
        // After the section, so the page draws it from its first frame; the notch unpins as for a new window.
        if reopened {
            let _ = app.emit(EVENT, true);
        }
        return Ok(());
    }
    *PENDING.lock().unwrap() = section;
    *PENDING_QUERY.lock().unwrap() = query;
    // A window still going holds the label.
    crate::clipboard::wait_for(Duration::from_secs(3), || app.get_webview_window(LABEL).is_none());
    let config = app.config().app.windows.iter().find(|w| w.label == LABEL).cloned().ok_or("Settings window missing in config")?;
    // A portable copy gives this window the notch's WebView2 folder too (portable.rs).
    let window = WebviewWindowBuilder::from_config(&app, &config)
        .map(|b| b.on_navigation(crate::own_page))
        .map(|builder| match *BACKGROUND.lock().unwrap() {
            Some([r, g, b]) => builder.background_color(Color(r, g, b, 255)),
            None => builder,
        })
        .map(|b| match crate::portable::data_dir() {
            Some(dir) => b.data_directory(dir),
            None => b,
        })
        .and_then(|b| b.build())
        .map_err(|e| e.to_string())?;
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        HANDLE.store(hwnd.0 as isize, Ordering::Relaxed);
    }
    // Opened during a recording or screenshot, or while Crest is hidden from screen sharing: left out of it like the notch.
    #[cfg(windows)]
    crate::capture::exclude_if_capturing(&app);
    #[cfg(not(windows))]
    crate::sharing::protect_new(&app);
    if let Some((position, _)) = spot(&app) {
        let _ = window.set_position(position);
    }
    // Before the first show, so the focus it gets is already seen.
    let handle = app.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::Focused(on) => FOCUSED.store(*on, Ordering::Relaxed),
        WindowEvent::CloseRequested { api, .. } => {
            if !LOADED.load(Ordering::Relaxed) {
                return;
            }
            api.prevent_close();
            let Some(close) = KEPT.hide() else { return };
            FOCUSED.store(false, Ordering::Relaxed);
            if let Some(window) = handle.get_webview_window(LABEL) {
                let _ = window.hide();
                #[cfg(windows)]
                crate::forget_window(&window);
            }
            let _ = handle.emit(EVENT, false);
            let handle = handle.clone();
            std::thread::spawn(move || {
                std::thread::sleep(KEEP_HIDDEN);
                if KEPT.expire(close) {
                    if let Some(window) = handle.get_webview_window(LABEL) {
                        let _ = window.destroy();
                    }
                }
            });
        }
        WindowEvent::Destroyed => {
            HANDLE.store(0, Ordering::Relaxed);
            LOADED.store(false, Ordering::Relaxed);
            FOCUSED.store(false, Ordering::Relaxed);
            if !KEPT.destroyed() {
                let _ = handle.emit(EVENT, false);
            }
        }
        _ => {}
    });
    window.show().map_err(|e| e.to_string())?;
    let _ = window.set_focus();
    let _ = app.emit(EVENT, true);
    Ok(())
}

/// The bar's search text for the window's own search field: trimmed, 1 to 100 characters, no control characters.
pub(crate) fn query_ok(text: &str) -> Option<String> {
    let text = text.trim();
    ((1..=100).contains(&text.chars().count()) && !text.chars().any(char::is_control)).then(|| text.to_string())
}

/// The search text the page opens with, asked once when it loads.
#[tauri::command]
pub fn settings_window_query() -> Option<String> {
    PENDING_QUERY.lock().unwrap().take()
}

/// The section the page opens on, asked once when it loads, after it started to listen.
#[tauri::command]
pub fn settings_window_section() -> Option<String> {
    LOADED.store(true, Ordering::Relaxed);
    PENDING.lock().unwrap().take()
}

/// The theme's background (`--color-notch`), sent by the notch when it changes. Only the next window takes it: a page already
/// open draws its own.
#[tauri::command]
pub fn settings_window_background(color: String) {
    *BACKGROUND.lock().unwrap() = parse_hex(&color);
}

/// "#rrggbb", the form the theme writes its colours in; anything else leaves the window black.
fn parse_hex(s: &str) -> Option<[u8; 3]> {
    let hex = s.strip_prefix('#').filter(|h| h.len() == 6 && h.bytes().all(|b| b.is_ascii_hexdigit()))?;
    let byte = |i: usize| u8::from_str_radix(&hex[i..i + 2], 16).ok();
    Some([byte(0)?, byte(2)?, byte(4)?])
}

/// Tray "Settings …" and a second launch.
pub(crate) fn open_settings(app: &AppHandle, section: Option<String>) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let _ = settings_window_open(section, None, app).await;
    });
}

/// Has the settings window the keyboard?
pub(crate) fn focused() -> bool {
    FOCUSED.load(Ordering::Relaxed)
}

/// Where a window opens and how large, on the monitor under the pointer (the primary one if that fails), at that monitor's
/// scale (`placed`). Set before the first show: `center()` and `outer_size()` measure a new window at the scale of the
/// monitor it was created on.
fn spot(app: &AppHandle) -> Option<(PhysicalPosition<i32>, LogicalSize<f64>)> {
    let monitor = app
        .cursor_position()
        .ok()
        .and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten())?;
    Some(placed(monitor.work_area(), monitor.scale_factor()))
}

/// SIZE centred in `area`, a monitor's work area, and no larger than it: `preventOverflow` (tauri.conf.json) limits a window
/// only as it is created, not one that opens again.
fn placed(area: &PhysicalRect<i32, u32>, scale: f64) -> (PhysicalPosition<i32>, LogicalSize<f64>) {
    let room = area.size.to_logical::<f64>(scale);
    let size = LogicalSize::new(SIZE.0.min(room.width), SIZE.1.min(room.height));
    let mid = |start: i32, room: u32, len: f64| start + (room as i32 - (len * scale) as i32) / 2;
    (PhysicalPosition::new(mid(area.position.x, area.size.width, size.width), mid(area.position.y, area.size.height, size.height)), size)
}

/// A section id as the settings name them: 1 to 40 of a-z, 0-9 and '-'. It ends up in a selector on the page.
fn section_ok(s: &str) -> bool {
    (1..=40).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// Takes the flag; false while another open holds it.
fn begin_open(flag: &AtomicBool) -> bool {
    !flag.swap(true, Ordering::AcqRel)
}

fn end_open(flag: &AtomicBool) {
    flag.store(false, Ordering::Release);
}

/// Gives OPENING back on every way out of an open, a failed build included.
struct Opening;

impl Drop for Opening {
    fn drop(&mut self) {
        end_open(&OPENING);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_plain_section_ids_pass() {
        assert!(section_ok("updates") && section_ok("ai-usage") && section_ok("a1"));
        assert!(!section_ok("") && !section_ok("Updates") && !section_ok("x\"]") && !section_ok("a b"));
        assert!(!section_ok(&"a".repeat(41)));
    }

    #[test]
    fn a_search_text_is_kept_trimmed_short_and_without_control_characters() {
        assert_eq!(super::query_ok("  dock size  ").as_deref(), Some("dock size"));
        assert_eq!(super::query_ok("Höhe 48").as_deref(), Some("Höhe 48"));
        assert_eq!(super::query_ok("   "), None);
        assert_eq!(super::query_ok("a\u{0}b"), None);
        assert_eq!(super::query_ok(&"x".repeat(101)), None);
        assert!(super::query_ok(&"é".repeat(100)).is_some());
    }

    #[test]
    fn only_six_digit_hex_colours_parse() {
        assert_eq!(parse_hex("#111318"), Some([0x11, 0x13, 0x18]));
        assert_eq!(parse_hex("#F9F9FF"), Some([0xf9, 0xf9, 0xff]));
        assert_eq!(parse_hex("rgb(0 0 0)"), None);
        assert_eq!(parse_hex("#fff"), None);
        assert_eq!(parse_hex(""), None);
    }

    #[test]
    fn a_closed_window_is_destroyed_only_if_it_stays_hidden() {
        let kept = Kept::new();
        let first = kept.hide().unwrap();
        assert_eq!(kept.hide(), None); // a second close while hidden plans nothing more
        assert_eq!(kept.show(), Life::Hidden(first)); // opened again: the page draws again
        assert!(!kept.expire(first));
        assert_eq!(kept.show(), Life::Open); // already shown: nothing to draw again
        let second = kept.hide().unwrap();
        assert!(!kept.expire(first) && kept.expire(second));
        assert!(kept.destroyed()); // its close was announced when it hid
        assert!(!kept.destroyed() && !kept.expire(second)); // closed for good while shown: announced as it goes
    }

    #[test]
    fn an_open_does_not_take_a_window_already_being_destroyed() {
        let kept = Kept::new();
        let close = kept.hide().unwrap();
        assert!(kept.expire(close));
        assert_eq!(kept.show(), Life::Going); // the open builds a new window
        assert!(!kept.expire(close) && kept.hide().is_none());
        kept.destroyed();
        assert_eq!(kept.show(), Life::Open);
        assert!(kept.hide().is_some_and(|next| next != close)); // the new window's own close
    }

    #[test]
    fn a_window_opens_centred_and_never_larger_than_the_work_area() {
        // Position and size in pixels, for a work area on a monitor at `scale`.
        let at = |(x, y, w, h): (i32, i32, u32, u32), scale: f64| {
            let (position, size) = placed(&PhysicalRect { position: (x, y).into(), size: (w, h).into() }, scale);
            let size = size.to_physical::<u32>(scale);
            ((position.x, position.y), (size.width, size.height))
        };
        assert_eq!(at((0, 0, 1920, 1040), 1.0), ((550, 220), (820, 600)));
        // 1920x1080 at 175 %: 600 high, its bottom would be under the taskbar.
        assert_eq!(at((0, 0, 1920, 996), 1.75), ((242, 0), (1435, 996)));
        // A monitor left of the primary one, with a bar on its top edge.
        assert_eq!(at((-2560, 60, 2560, 1380), 1.25), ((-1793, 375), (1025, 750)));
    }

    #[test]
    fn opening_twice_builds_once() {
        let flag = std::sync::atomic::AtomicBool::new(false);
        assert!(begin_open(&flag));
        assert!(!begin_open(&flag)); // a second click while the first build runs
        end_open(&flag);
        assert!(begin_open(&flag));
    }
}
