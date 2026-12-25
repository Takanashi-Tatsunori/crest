//! Volume per app (like the Windows volume mixer) and "open the playing app".
//!
//! - Mixer: WASAPI audio sessions of the default output device, grouped by program
//!   (Chrome plays from several processes but is one row, like in Windows).
//!   Setting a level changes every session of that program.
//! - The media session (GSMTC) only knows an app ID ("Spotify.exe", "Chrome",
//!   "SpotifyAB.SpotifyMusic_…!Spotify"). It is matched to a program by name; the
//!   matching row is marked `media`, so the player can show its volume.
//! - Open: the program's window comes to the front (for browsers the window whose
//!   title has the track); packaged apps without a window are activated by their app
//!   ID, desktop apps without one (closed to the tray) are started again.

use std::cell::LazyCell;
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

use base64::Engine;
use serde::Serialize;
use tauri::State;
use windows::core::{Interface, BOOL, HSTRING, PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, FILETIME, HANDLE, HWND, LPARAM, TRUE};
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GdiFlush, GetDIBits, GetObjectW, SelectObject, BITMAP, BITMAPINFO,
    BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP,
};
use windows::Win32::Media::Audio::{
    eConsole, eRender, AudioSessionStateExpired, IAudioSessionControl2, IAudioSessionManager2, IMMDeviceEnumerator, ISimpleAudioVolume,
    MMDeviceEnumerator,
};
use windows::Win32::Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW, FILE_FLAGS_AND_ATTRIBUTES};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, CLSCTX_LOCAL_SERVER, COINIT_MULTITHREADED};
use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
use windows::Win32::System::Threading::{
    GetCurrentProcessId, GetProcessTimes, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VK_MENU};
use windows::Win32::UI::Shell::{
    ApplicationActivationManager, IApplicationActivationManager, SHGetFileInfoW, ACTIVATEOPTIONS, SHFILEINFOW, SHGFI_FLAGS, SHGFI_ICON,
    SHGFI_LARGEICON, SHGFI_USEFILEATTRIBUTES,
};
use windows::Win32::UI::WindowsAndMessaging::{
    DestroyIcon, DrawIconEx, EnumWindows, GetForegroundWindow, GetIconInfo, GetWindow, GetWindowTextLengthW, GetWindowTextW,
    GetWindowThreadProcessId, IsIconic, IsWindowVisible, SetForegroundWindow, ShowWindow, DI_IMAGE, DI_MASK, GW_OWNER, HICON, ICONINFO,
    SW_RESTORE,
};

use crate::media::MediaState;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppVolume {
    /// Lowercase exe file name; identifies the row when setting the volume.
    id: String,
    name: String,
    /// PNG data URL of the program icon.
    icon: Option<String>,
    level: f32,
    muted: bool,
    /// This program is the source of what is playing.
    media: bool,
}

/// Icon and display name per exe path, reading them is the slow part; and whether each session's process is Crest's own, by its pid
/// and creation time, as the last list found it.
#[derive(Default)]
pub struct MixerState(Mutex<HashMap<String, (String, Option<String>)>>, Mutex<HashMap<(u32, u64), bool>>);

struct Entry {
    exe_path: String,
    volume: ISimpleAudioVolume,
}

/// `own` and the processes below it that are Crest's own: WebView2 (which plays Crest's sounds) and Crest's helpers. The walk stops at
/// any other program, so an app started from Crest's taskbar, Start or launcher (a child of Crest, as apps started from Windows' own
/// taskbar are children of Explorer) and that app's own children stay in the mixer. From (process, parent, Crest's own) triples.
fn tree_of(own: u32, procs: &[(u32, u32, bool)]) -> HashSet<u32> {
    let mut tree = HashSet::from([own]);
    // Not in order: a child can be listed before its parent.
    while procs.iter().any(|(pid, parent, mine)| *mine && tree.contains(parent) && tree.insert(*pid)) {}
    tree
}

/// Whether a process by its exe file name can be part of Crest: WebView2's processes, or another copy of Crest's own exe.
fn crest_side(exe: &str, own_exe: &str) -> bool {
    let exe = exe.to_lowercase();
    exe == "msedgewebview2.exe" || (!own_exe.is_empty() && exe == own_exe)
}

/// (process, parent, `crest_side`) for every process, from one Toolhelp snapshot: no process is opened. None when Windows gives no
/// snapshot.
fn parent_pairs() -> Option<Vec<(u32, u32, bool)>> {
    let own_exe = std::env::current_exe().ok().map(|p| file_name(&p.to_string_lossy())).unwrap_or_default();
    let mut out = Vec::new();
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0).ok()?;
        let mut entry = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut more = Process32FirstW(snap, &mut entry).is_ok();
        while more {
            let len = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
            let exe = String::from_utf16_lossy(&entry.szExeFile[..len]);
            out.push((entry.th32ProcessID, entry.th32ParentProcessID, crest_side(&exe, &own_exe)));
            more = Process32NextW(snap, &mut entry).is_ok();
        }
        let _ = CloseHandle(snap);
    }
    (!out.is_empty()).then_some(out)
}

/// Whether each session process, by (pid, creation time), is Crest's or one of its own processes (WebView2 plays Crest's own sounds,
/// alarm and focus sound, from one of them; apps Crest started are not, see `tree_of`): as `known` has it, else from the tree below `own`, listed by `parents` only when a process is
/// new. The verdicts to keep for the next list; a new process has none while `parents` fails, so the next list asks again.
fn own_verdicts(sessions: &[(u32, u64)], known: &HashMap<(u32, u64), bool>, own: u32, parents: impl FnOnce() -> Option<Vec<(u32, u32, bool)>>) -> HashMap<(u32, u64), bool> {
    let tree = LazyCell::new(|| parents().map(|pairs| tree_of(own, &pairs)));
    sessions
        .iter()
        .filter_map(|&key| {
            let mine = match known.get(&key) {
                Some(&mine) => mine,
                None => key.0 == own || tree.as_ref()?.contains(&key.0),
            };
            Some((key, mine))
        })
        .collect()
}

/// `own`: the verdicts of the last list, replaced by this one's, and Crest's own sessions left out (the list); None for every session
/// (setting a level never needs them told apart).
fn sessions(own: Option<&mut HashMap<(u32, u64), bool>>) -> windows::core::Result<Vec<Entry>> {
    unsafe {
        // Own thread per call (spawn_blocking) → MTA; "already initialized" is fine.
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let manager: IAudioSessionManager2 = devices.GetDefaultAudioEndpoint(eRender, eConsole)?.Activate(CLSCTX_ALL, None)?;
        let list = manager.GetSessionEnumerator()?;
        let mut out = Vec::new();
        for i in 0..list.GetCount()? {
            let Ok(control) = list.GetSession(i) else { continue };
            let Ok(control) = control.cast::<IAudioSessionControl2>() else { continue };
            // S_OK = the "System sounds" session (S_FALSE otherwise); Windows lists it apart.
            if control.IsSystemSoundsSession() == windows::Win32::Foundation::S_OK {
                continue;
            }
            if control.GetState().is_ok_and(|s| s == AudioSessionStateExpired) {
                continue;
            }
            let Ok(pid) = control.GetProcessId() else { continue };
            if pid == 0 {
                continue;
            }
            let Some((exe_path, created)) = process_info(pid) else { continue };
            let Ok(volume) = control.cast::<ISimpleAudioVolume>() else { continue };
            out.push(((pid, created), Entry { exe_path, volume }));
        }
        if let Some(known) = own {
            let keys: Vec<(u32, u64)> = out.iter().map(|(key, _)| *key).collect();
            *known = own_verdicts(&keys, known, GetCurrentProcessId(), parent_pairs);
            out.retain(|(key, _)| known.get(key) != Some(&true));
        }
        Ok(out.into_iter().map(|(_, e)| e).collect())
    }
}

unsafe fn image_path(handle: HANDLE) -> Option<String> {
    let mut buf = [0u16; 1024];
    let mut len = buf.len() as u32;
    QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len).ok()?;
    Some(String::from_utf16_lossy(&buf[..len as usize]))
}

pub(crate) fn process_path(pid: u32) -> Option<String> {
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let path = image_path(handle);
        let _ = CloseHandle(handle);
        path
    }
}

/// `process_path` and the process's creation time, from one handle: a pid Windows gives out again comes with another time.
fn process_info(pid: u32) -> Option<(String, u64)> {
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let path = image_path(handle);
        let (mut created, mut exited, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
        let _ = GetProcessTimes(handle, &mut created, &mut exited, &mut kernel, &mut user);
        let _ = CloseHandle(handle);
        Some((path?, (created.dwHighDateTime as u64) << 32 | created.dwLowDateTime as u64))
    }
}

pub(crate) fn file_name(path: &str) -> String {
    path.rsplit(['\\', '/']).next().unwrap_or(path).to_lowercase()
}

/// Letters and digits only, lowercase: "AppleMusic.exe" and "AppleInc.AppleMusicWin_…" compare.
fn squash(s: &str) -> String {
    s.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>().to_lowercase()
}

/// Does the media app ID belong to this exe? Firefox reports a fixed hash instead of a name.
pub(crate) fn matches(app_id: &str, exe: &str) -> bool {
    let stem = squash(exe.strip_suffix(".exe").unwrap_or(exe));
    let id = squash(app_id.strip_suffix(".exe").unwrap_or(app_id));
    if stem.is_empty() || id.is_empty() {
        return false;
    }
    if id == "308046b0af4a39cb" {
        return stem == "firefox";
    }
    id == stem || (stem.len() >= 4 && id.contains(&stem))
}

#[tauri::command]
pub async fn mixer_list(media: State<'_, MediaState>, cache: State<'_, MixerState>) -> Result<Vec<AppVolume>, String> {
    let playing = media.shown().map(|(id, _)| id).unwrap_or_default();
    let known: HashMap<String, (String, Option<String>)> = cache.0.lock().unwrap().clone();
    let mut own = cache.1.lock().unwrap().clone();
    let (rows, fresh, own) = tauri::async_runtime::spawn_blocking(move || -> windows::core::Result<_> {
        let mut rows: Vec<AppVolume> = Vec::new();
        let mut fresh = HashMap::new();
        for e in sessions(Some(&mut own))? {
            let id = file_name(&e.exe_path);
            let (level, muted) = unsafe { (e.volume.GetMasterVolume().unwrap_or(1.0), e.volume.GetMute().is_ok_and(|m| m.as_bool())) };
            // Several sessions of one program: one row, the loudest unmuted level wins.
            if let Some(row) = rows.iter_mut().find(|r| r.id == id) {
                // Rows so far all muted: the first audible session replaces their level; all muted: the loudest.
                if !muted && row.muted {
                    row.level = level;
                } else if muted == row.muted {
                    row.level = row.level.max(level);
                }
                row.muted &= muted;
                continue;
            }
            let (name, icon) = known.get(&e.exe_path).cloned().unwrap_or_else(|| {
                let info = (display_name(&e.exe_path), icon_png(&e.exe_path));
                fresh.insert(e.exe_path.clone(), info.clone());
                info
            });
            rows.push(AppVolume { media: !playing.is_empty() && matches(&playing, &id), id, name, icon, level, muted });
        }
        Ok((rows, fresh, own))
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.message())?;
    cache.0.lock().unwrap().extend(fresh);
    *cache.1.lock().unwrap() = own;
    Ok(rows)
}

/// Sets level (0..1) and/or mute for every session of the program `id`.
#[tauri::command]
pub async fn mixer_set(id: String, level: Option<f32>, muted: Option<bool>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || -> windows::core::Result<()> {
        for e in sessions(None)?.into_iter().filter(|e| file_name(&e.exe_path) == id) {
            unsafe {
                if let Some(l) = level {
                    e.volume.SetMasterVolume(l.clamp(0.0, 1.0), std::ptr::null())?;
                    if l > 0.0 && muted.is_none() {
                        let _ = e.volume.SetMute(false, std::ptr::null());
                    }
                }
                if let Some(m) = muted {
                    e.volume.SetMute(m, std::ptr::null())?;
                }
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.message())
}

/// `level` moved by `step`, kept in 0..1 and on a whole percent.
fn stepped(level: f32, step: f32) -> f32 {
    ((level + step).clamp(0.0, 1.0) * 100.0).round() / 100.0
}

/// One wheel step on the bar (taskbar/tasks.rs `taskbar_app_volume`): every session of the program at `exe_path` moves by `step`
/// from the first one's level, unmuted when it goes up. The new level, None when the program has no session. Blocking.
pub(crate) fn step_app(exe_path: &str, step: f32) -> windows::core::Result<Option<f32>> {
    let id = file_name(exe_path);
    let all: Vec<Entry> = sessions(None)?.into_iter().filter(|e| file_name(&e.exe_path) == id).collect();
    let Some(first) = all.first() else { return Ok(None) };
    let level = stepped(unsafe { first.volume.GetMasterVolume() }?, step);
    for e in &all {
        unsafe {
            e.volume.SetMasterVolume(level, std::ptr::null())?;
            if step > 0.0 {
                let _ = e.volume.SetMute(false, std::ptr::null());
            }
        }
    }
    Ok(Some(level))
}

/// "Google Chrome" from the exe's version info, otherwise the file name ("Spotify").
pub(crate) fn display_name(path: &str) -> String {
    description(path).filter(|d| !d.trim().is_empty()).unwrap_or_else(|| {
        let stem = file_name(path);
        let stem = stem.strip_suffix(".exe").unwrap_or(&stem);
        let mut c = stem.chars();
        c.next().map(|f| f.to_uppercase().chain(c).collect()).unwrap_or_default()
    })
}

fn description(path: &str) -> Option<String> {
    unsafe {
        let path = HSTRING::from(path);
        let size = GetFileVersionInfoSizeW(&path, None);
        if size == 0 {
            return None;
        }
        let mut data = vec![0u8; size as usize];
        GetFileVersionInfoW(&path, None, size, data.as_mut_ptr().cast()).ok()?;
        // First language/codepage pair.
        let mut ptr = std::ptr::null_mut();
        let mut len = 0u32;
        if !VerQueryValueW(data.as_ptr().cast(), &HSTRING::from(r"\VarFileInfo\Translation"), &mut ptr, &mut len).as_bool() || len < 4 {
            return None;
        }
        let pair = *(ptr as *const [u16; 2]);
        let key = format!(r"\StringFileInfo\{:04x}{:04x}\FileDescription", pair[0], pair[1]);
        if !VerQueryValueW(data.as_ptr().cast(), &HSTRING::from(key), &mut ptr, &mut len).as_bool() || len == 0 {
            return None;
        }
        let text = std::slice::from_raw_parts(ptr as *const u16, len as usize);
        Some(String::from_utf16_lossy(text).trim_end_matches('\0').to_string())
    }
}

/// The exe's 32 px icon as a PNG data URL.
pub(crate) fn icon_png(path: &str) -> Option<String> {
    // The first lookup of the process makes the shell's icon list, and those at the same time as it come back without an icon: one for
    // no file in particular goes ahead of them all.
    static LIST: std::sync::Once = std::sync::Once::new();
    LIST.call_once(|| {
        if let Some(icon) = shell_icon(".exe", SHGFI_USEFILEATTRIBUTES) {
            let _ = unsafe { DestroyIcon(icon) };
        }
    });
    let icon = shell_icon(path, SHGFI_FLAGS(0))?;
    let png = unsafe { icon_to_png(icon) };
    let _ = unsafe { DestroyIcon(icon) };
    Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png?)))
}

/// The shell's 32 px icon of a file, for the caller to destroy.
fn shell_icon(path: &str, flags: SHGFI_FLAGS) -> Option<HICON> {
    let mut info = SHFILEINFOW::default();
    let size = std::mem::size_of::<SHFILEINFOW>() as u32;
    let ok = unsafe { SHGetFileInfoW(&HSTRING::from(path), FILE_FLAGS_AND_ATTRIBUTES(0), Some(&mut info), size, SHGFI_ICON | SHGFI_LARGEICON | flags) };
    (ok != 0 && !info.hIcon.is_invalid()).then_some(info.hIcon)
}

pub(crate) unsafe fn icon_to_png(icon: HICON) -> Option<Vec<u8>> {
    let mut ii = ICONINFO::default();
    GetIconInfo(icon, &mut ii).ok()?;
    let result = (|| {
        let (w, h, px) = if ii.hbmColor.is_invalid() { mask_only(icon, ii.hbmMask)? } else { colour(ii.hbmColor, ii.hbmMask)? };
        let img = image::RgbaImage::from_raw(w as u32, h as u32, px)?;
        let mut png = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).ok()?;
        Some(png)
    })();
    if !ii.hbmColor.is_invalid() {
        let _ = DeleteObject(ii.hbmColor.into());
    }
    if !ii.hbmMask.is_invalid() {
        let _ = DeleteObject(ii.hbmMask.into());
    }
    result
}

/// A 32-bit top-down DIB of `w` by `h`.
fn dib_info(w: i32, h: i32) -> BITMAPINFO {
    let header = BITMAPINFOHEADER {
        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: w,
        biHeight: -h,
        biPlanes: 1,
        biBitCount: 32,
        biCompression: BI_RGB.0,
        ..Default::default()
    };
    BITMAPINFO { bmiHeader: header, ..Default::default() }
}

/// An icon's colour bitmap as RGBA, with its size. One without alpha (an old icon, or one drawn at run time with GDI) is clear
/// where its AND mask `mask` is set and opaque elsewhere.
unsafe fn colour(bitmap: HBITMAP, mask: HBITMAP) -> Option<(i32, i32, Vec<u8>)> {
    let mut bm = BITMAP::default();
    if GetObjectW(bitmap.into(), std::mem::size_of::<BITMAP>() as i32, Some((&mut bm as *mut BITMAP).cast())) == 0 {
        return None;
    }
    let (w, h) = (bm.bmWidth, bm.bmHeight);
    let dc = CreateCompatibleDC(None);
    // As a 32-bit DIB; a monochrome mask reads black where clear and white where set.
    let read = |bitmap: HBITMAP| {
        let mut px = vec![0u8; (w * h * 4) as usize];
        let lines = GetDIBits(dc, bitmap, 0, h as u32, Some(px.as_mut_ptr().cast()), &mut dib_info(w, h), DIB_RGB_COLORS);
        (lines != 0).then_some(px)
    };
    let px = read(bitmap);
    let no_alpha = px.as_ref().is_some_and(|px| px.chunks(4).all(|p| p[3] == 0));
    let and = if no_alpha { read(mask) } else { None };
    let _ = DeleteDC(dc);
    let mut px = px?;
    // BGRA → RGBA. Without alpha, a mask that cannot be read leaves the icon fully opaque.
    for (i, p) in px.chunks_mut(4).enumerate() {
        p.swap(0, 2);
        if no_alpha {
            p[3] = if and.as_ref().is_some_and(|m| m[i * 4] != 0) { 0 } else { 255 };
        }
    }
    Some((w, h, px))
}

/// A mask-only (monochrome) icon has no colour bitmap; its mask is the AND mask above the image, twice the icon's height. Its
/// image and its mask are drawn apart into a 32-bit DIB, each over a fill that leaves it as it is whether the draw copies or
/// combines: black and white as RGBA, transparent where the mask is set over a black image.
unsafe fn mask_only(icon: HICON, mask: HBITMAP) -> Option<(i32, i32, Vec<u8>)> {
    let mut bm = BITMAP::default();
    if GetObjectW(mask.into(), std::mem::size_of::<BITMAP>() as i32, Some((&mut bm as *mut BITMAP).cast())) == 0 {
        return None;
    }
    let (w, h) = (bm.bmWidth, bm.bmHeight / 2);
    if w <= 0 || h <= 0 {
        return None;
    }
    let len = (w * h * 4) as usize;
    let dc = CreateCompatibleDC(None);
    let mut bits = std::ptr::null_mut();
    let dib = CreateDIBSection(Some(dc), &dib_info(w, h), DIB_RGB_COLORS, &mut bits, None, 0);
    let px = match dib {
        Ok(dib) if !bits.is_null() => {
            let old = SelectObject(dc, dib.into());
            let draw = |flags, fill| {
                let _ = GdiFlush();
                std::ptr::write_bytes(bits as *mut u8, fill, len);
                DrawIconEx(dc, 0, 0, icon, w, h, 0, None, flags).ok()?;
                let _ = GdiFlush();
                Some(std::slice::from_raw_parts(bits as *const u8, len).to_vec())
            };
            let px = draw(DI_IMAGE, 0x00).zip(draw(DI_MASK, 0xFF)).map(|(mut image, mask)| {
                for (p, m) in image.chunks_mut(4).zip(mask.chunks(4)) {
                    p[3] = if m[0] != 0 && p[..3] == [0, 0, 0] { 0 } else { 255 };
                }
                image
            });
            SelectObject(dc, old);
            px
        }
        _ => None,
    };
    if let Ok(dib) = dib {
        let _ = DeleteObject(dib.into());
    }
    let _ = DeleteDC(dc);
    px.map(|px| (w, h, px))
}

// ── Open the playing app ─────────────────────────────────────────────────────

/// Brings the app of the shown media session to the front.
#[tauri::command]
pub async fn media_open_source(media: State<'_, MediaState>) -> Result<bool, String> {
    let Some((app_id, title)) = media.shown() else { return Ok(false) };
    tauri::async_runtime::spawn_blocking(move || open_source(&app_id, &title)).await.map_err(|e| e.to_string())
}

fn open_source(app_id: &str, title: &str) -> bool {
    // A window of the program wins: it keeps the exact window (and browser tab).
    if let Some(hwnd) = find_window(app_id, title) {
        return bring_to_front(hwnd);
    }
    // Packaged apps (Store Spotify, Apple Music): Windows activates them by ID.
    if app_id.contains('!') {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            if let Ok(manager) = CoCreateInstance::<_, IApplicationActivationManager>(&ApplicationActivationManager, None, CLSCTX_LOCAL_SERVER) {
                return manager.ActivateApplication(&HSTRING::from(app_id), PCWSTR::null(), ACTIVATEOPTIONS(0)).is_ok();
            }
        }
    }
    // Running without a window (Spotify closed to the tray): starting the exe again
    // makes single-instance apps show their window. Browsers never get here, they
    // always play inside a window.
    running_exe(app_id).is_some_and(|exe| std::process::Command::new(exe).spawn().is_ok())
}

fn running_exe(app_id: &str) -> Option<std::path::PathBuf> {
    use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
    let mut sys = System::new();
    sys.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing().with_exe(UpdateKind::OnlyIfNotSet));
    sys.processes().values().filter_map(|p| p.exe()).find(|exe| matches(app_id, &file_name(&exe.to_string_lossy()))).map(|p| p.to_path_buf())
}

struct Search<'a> {
    app_id: &'a str,
    title: String,
    /// (window, its title contains the track)
    found: Vec<(HWND, bool)>,
}

/// Visible top-level window of the program, the one showing the track first
/// (a browser's window title is its active tab). Z-order otherwise: last used first.
fn find_window(app_id: &str, title: &str) -> Option<HWND> {
    let mut search = Search { app_id, title: title.to_lowercase(), found: Vec::new() };
    unsafe {
        let _ = EnumWindows(Some(collect), LPARAM(&mut search as *mut Search as isize));
    }
    search.found.iter().find(|(_, t)| *t).or(search.found.first()).map(|(h, _)| *h)
}

unsafe extern "system" fn collect(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let search = &mut *(lparam.0 as *mut Search);
    if !IsWindowVisible(hwnd).as_bool() || GetWindow(hwnd, GW_OWNER).is_ok_and(|o| !o.is_invalid()) {
        return TRUE;
    }
    let len = GetWindowTextLengthW(hwnd);
    if len == 0 {
        return TRUE;
    }
    let mut pid = 0u32;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    let Some(path) = process_path(pid) else { return TRUE };
    if !matches(search.app_id, &file_name(&path)) {
        return TRUE;
    }
    let mut buf = vec![0u16; len as usize + 1];
    let n = GetWindowTextW(hwnd, &mut buf);
    let text = String::from_utf16_lossy(&buf[..n as usize]).to_lowercase();
    search.found.push((hwnd, !search.title.is_empty() && text.contains(&search.title)));
    TRUE
}

fn bring_to_front(hwnd: HWND) -> bool {
    unsafe {
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        }
        if SetForegroundWindow(hwnd).as_bool() && GetForegroundWindow() == hwnd {
            return true;
        }
        // Windows only lets the foreground app hand over focus. A tapped Alt counts as
        // user input and unlocks it (the usual way, e.g. used by PowerToys Run).
        let alt = |flags| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VK_MENU, dwFlags: flags, ..Default::default() } },
        };
        SendInput(&[alt(Default::default()), alt(KEYEVENTF_KEYUP)], std::mem::size_of::<INPUT>() as i32);
        SetForegroundWindow(hwnd).as_bool()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_wheel_step_stays_in_range_on_whole_percent() {
        assert_eq!(stepped(0.5, 0.02), 0.52);
        assert_eq!(stepped(0.99, 0.02), 1.0);
        assert_eq!(stepped(0.01, -0.02), 0.0);
        assert_eq!(stepped(0.333, 0.0), 0.33);
    }

    #[test]
    fn the_tree_holds_crests_own_children_and_grandchildren() {
        // Listed child first, as a process list can be.
        let tree = tree_of(10, &[(30, 20, true), (20, 10, true), (40, 99, true), (11, 1, true)]);
        assert_eq!(tree, HashSet::from([10, 20, 30]));
    }

    #[test]
    fn an_app_started_from_crest_stays_in_the_mixer_with_its_children() {
        // 20: WebView2 under Crest; 50: Chrome started from Crest's taskbar, 60 its audio process (also Chrome), 70 a WebView2 of that app.
        let procs = [(20, 10, true), (21, 20, true), (50, 10, false), (60, 50, false), (70, 50, true)];
        assert_eq!(tree_of(10, &procs), HashSet::from([10, 20, 21]));
        let own = own_verdicts(&[(21, 1), (50, 1), (60, 1), (70, 1)], &HashMap::new(), 10, || Some(procs.to_vec()));
        assert_eq!(own, HashMap::from([((21, 1), true), ((50, 1), false), ((60, 1), false), ((70, 1), false)]));
    }

    #[test]
    fn webview2_and_crests_own_exe_are_crest_side_and_nothing_else() {
        assert!(crest_side("msedgewebview2.exe", "crest.exe"));
        assert!(crest_side("MSEdgeWebView2.exe", "crest.exe"));
        assert!(crest_side("Crest.exe", "crest.exe"));
        assert!(!crest_side("chrome.exe", "crest.exe"));
        assert!(!crest_side("Discord.exe", "crest.exe"));
        assert!(!crest_side("", ""));
    }

    #[test]
    fn a_session_process_is_told_apart_once_per_pid_and_creation_time() {
        let walks = std::cell::Cell::new(0);
        let parents = || {
            walks.set(walks.get() + 1);
            Some(vec![(20, 10, true), (30, 99, true)])
        };
        let first = own_verdicts(&[(20, 1), (30, 1)], &HashMap::new(), 10, parents);
        assert_eq!(first, HashMap::from([((20, 1), true), ((30, 1), false)]));
        assert_eq!(walks.get(), 1);
        // The same processes on the next poll: no walk.
        assert_eq!(own_verdicts(&[(30, 1), (20, 1)], &first, 10, parents), first);
        assert_eq!(walks.get(), 1);
        // Pid 20 given out again to another program: a new creation time, walked again; a session gone is dropped.
        assert_eq!(own_verdicts(&[(20, 2)], &first, 10, || Some(vec![(20, 77, true)])), HashMap::from([((20, 2), false)]));
        // Windows refuses the snapshot: only Crest itself and what is known are told, and the next poll asks again for the rest.
        let refused = own_verdicts(&[(20, 1), (40, 1), (10, 1)], &first, 10, || None);
        assert_eq!(refused, HashMap::from([((20, 1), true), ((10, 1), true)]));
        assert_eq!(own_verdicts(&[(40, 1)], &refused, 10, || Some(vec![(40, 20, true), (20, 10, true)])), HashMap::from([((40, 1), true)]));
    }

    #[test]
    fn the_snapshot_lists_this_process_under_its_parent() {
        let me = unsafe { GetCurrentProcessId() };
        assert!(parent_pairs().unwrap().iter().any(|&(pid, parent, mine)| pid == me && parent != 0 && mine));
    }

    #[test]
    fn an_icon_without_alpha_is_clear_where_its_mask_is_set() {
        use windows::Win32::Graphics::Gdi::CreateBitmap;
        use windows::Win32::UI::WindowsAndMessaging::CreateIconIndirect;
        unsafe {
            // Red and blue with no alpha, as GDI draws; the mask (rows of 16 bits) is set over the blue.
            let colour = CreateBitmap(2, 1, 1, 32, Some([0x00FF_0000u32, 0x0000_00FF].as_ptr().cast()));
            let mask = CreateBitmap(2, 1, 1, 1, Some([0b0100_0000u8, 0].as_ptr().cast()));
            let icon = CreateIconIndirect(&ICONINFO { fIcon: TRUE, hbmMask: mask, hbmColor: colour, ..Default::default() }).unwrap();
            let png = icon_to_png(icon);
            let _ = DestroyIcon(icon);
            let _ = DeleteObject(colour.into());
            let _ = DeleteObject(mask.into());
            let px = image::load_from_memory(&png.unwrap()).unwrap().to_rgba8();
            assert_eq!(px.get_pixel(0, 0).0, [255, 0, 0, 255]);
            assert_eq!(px.get_pixel(1, 0).0[3], 0);
        }
    }
}
