"""End-to-end check of the taskbar's input indicator on a real Windows desktop (CI: windows-latest).

Starts the built crest.exe with WebView2's remote debugging on, turns the bar and its input indicator on through the page's own
localStorage, puts Notepad in front with the Japanese and then the Korean IME, and clicks the indicator with the real mouse, fast
and slow, while the language also changes under it. It fails when Crest exits or prints a panic, when a slow click does not
switch the IME, when the indicator shows another mode than Notepad's IME has, or when the IME no longer types after the clicks.
It saves screenshots of the indicator and a log in the output folder.

    python ime_indicator.py <crest.exe> <output folder>
"""

import ctypes
import ctypes.wintypes as W
import json
import os
import subprocess
import sys
import threading
import time
import urllib.request

import websocket
from PIL import ImageGrab

EXE, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
LOG = open(os.path.join(OUT, "e2e.log"), "w", encoding="utf-8")
# The runner's console is cp1252, which has no あ or 가.
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
PORT = 9222
FAILURES = []
MAIN_END = {}

user32 = ctypes.WinDLL("user32", use_last_error=True)
imm32 = ctypes.WinDLL("imm32")
kernel32 = ctypes.WinDLL("kernel32")
user32.SendMessageTimeoutW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM, W.UINT, W.UINT, ctypes.POINTER(ctypes.c_size_t)]
user32.PostMessageW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM]
user32.GetWindowThreadProcessId.argtypes = [W.HWND, ctypes.POINTER(W.DWORD)]
user32.GetKeyboardLayout.restype = ctypes.c_void_p
user32.LoadKeyboardLayoutW.restype = ctypes.c_void_p
imm32.ImmGetDefaultIMEWnd.restype = W.HWND
imm32.ImmGetDefaultIMEWnd.argtypes = [W.HWND]

WM_IME_CONTROL, IMC_GETCONVERSIONMODE, IMC_GETOPENSTATUS = 0x283, 1, 5
WM_INPUTLANGCHANGEREQUEST, WM_SETTEXT, WM_GETTEXT, WM_GETTEXTLENGTH = 0x50, 0x0C, 0x0D, 0x0E
SMTO_BLOCK, SMTO_ABORTIFHUNG = 1, 2
HKL = {"ja": 0x04110411, "ko": 0x04120412, "en": 0x04090409}


def say(*parts):
    line = " ".join(str(p) for p in parts)
    print(line, flush=True)
    LOG.write(line + "\n")
    LOG.flush()


def check(ok, what):
    say(("PASS " if ok else "FAIL ") + what)
    if not ok:
        FAILURES.append(what)
    return ok


# ---- Chrome DevTools Protocol, for the page's state (never for the clicks, which are the real mouse) ----

def targets():
    with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json/list", timeout=3) as r:
        return [t for t in json.load(r) if t.get("type") == "page"]


class Page:
    def __init__(self, target):
        self.url = target["url"]
        self.ws = websocket.create_connection(target["webSocketDebuggerUrl"], timeout=10, suppress_origin=True)
        self.n = 0

    def call(self, method, params=None):
        self.n += 1
        self.ws.send(json.dumps({"id": self.n, "method": method, "params": params or {}}))
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get("id") == self.n:
                return msg

    def eval(self, expr):
        r = self.call("Runtime.evaluate", {"expression": expr, "returnByValue": True, "awaitPromise": True})
        res = r.get("result", {})
        if "exceptionDetails" in res or "error" in r:
            say("eval failed:", json.dumps(r)[:1500])
            return None
        return res.get("result", {}).get("value")


def page(part, wait=60):
    end = time.time() + wait
    while time.time() < end:
        try:
            for t in targets():
                if part in t["url"]:
                    return Page(t)
        except Exception:
            pass
        time.sleep(0.5)
    return None


# ---- Win32 ----

def proc_alive(p):
    return p.poll() is None


def foreground_pid():
    pid = W.DWORD()
    user32.GetWindowThreadProcessId(user32.GetForegroundWindow(), ctypes.byref(pid))
    return pid.value


def front_name():
    h = user32.GetForegroundWindow()
    buf = ctypes.create_unicode_buffer(64)
    user32.GetClassNameW(h, buf, 64)
    return f"{foreground_pid()}:{buf.value}"


def notepad_window(pid):
    found = []

    @ctypes.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)
    def each(hwnd, _):
        p = W.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(p))
        if p.value == pid and user32.IsWindowVisible(hwnd):
            found.append(hwnd)
        return True

    user32.EnumWindows(each, 0)
    return found[0] if found else None


def edit_child(hwnd):
    kids = []

    @ctypes.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)
    def each(h, _):
        name = ctypes.create_unicode_buffer(64)
        user32.GetClassNameW(h, name, 64)
        if name.value in ("Edit", "RichEditD2DPT", "RICHEDIT50W"):
            kids.append(h)
        return True

    user32.EnumChildWindows(hwnd, each, 0)
    return kids[0] if kids else hwnd


def focus_class(hwnd):
    """The class of the window with the keyboard focus in `hwnd`'s thread."""
    class GUITHREADINFO(ctypes.Structure):
        _fields_ = [("cbSize", W.DWORD), ("flags", W.DWORD), ("hwndActive", W.HWND), ("hwndFocus", W.HWND), ("hwndCapture", W.HWND),
                    ("hwndMenuOwner", W.HWND), ("hwndMoveSize", W.HWND), ("hwndCaret", W.HWND), ("rcCaret", W.RECT)]
    info = GUITHREADINFO(cbSize=ctypes.sizeof(GUITHREADINFO))
    tid = user32.GetWindowThreadProcessId(hwnd, None)
    if not user32.GetGUIThreadInfo(tid, ctypes.byref(info)) or not info.hwndFocus:
        return None
    name = ctypes.create_unicode_buffer(64)
    user32.GetClassNameW(info.hwndFocus, name, 64)
    return f"{name.value} {info.hwndFocus}"


def text_of(hwnd):
    n = user32.SendMessageW(hwnd, WM_GETTEXTLENGTH, 0, 0)
    buf = ctypes.create_unicode_buffer(n + 1)
    user32.SendMessageW(hwnd, WM_GETTEXT, n + 1, buf)
    return buf.value


def ime_state(hwnd):
    """Notepad's IME open status and conversion mode, read as any app can (imm.h WM_IME_CONTROL)."""
    ime = imm32.ImmGetDefaultIMEWnd(edit_child(hwnd))
    if not ime:
        return None
    out = ctypes.c_size_t()
    if not user32.SendMessageTimeoutW(ime, WM_IME_CONTROL, IMC_GETOPENSTATUS, 0, SMTO_ABORTIFHUNG, 500, ctypes.byref(out)):
        return None
    opened = out.value != 0
    if not user32.SendMessageTimeoutW(ime, WM_IME_CONTROL, IMC_GETCONVERSIONMODE, 0, SMTO_ABORTIFHUNG, 500, ctypes.byref(out)):
        return None
    return opened, out.value


def expected_mode(lang, state):
    """The glyph Windows draws for this state (the same table as input.rs mode_glyph, written out again here)."""
    opened, conv = state
    native, kata, full = conv & 1, conv & 2, conv & 8
    if lang == "ja":
        if not opened:
            return "A"
        if native and kata:
            return "カ" if full else "_ｶ"
        if native:
            return "あ"
        return "Ａ" if full else "_A"
    if lang == "ko":
        return "가" if opened and native else "A"
    return None


def layout_of(hwnd):
    tid = user32.GetWindowThreadProcessId(hwnd, None)
    return (user32.GetKeyboardLayout(tid) or 0) & 0xFFFFFFFF


def set_language(hwnd, lang):
    user32.LoadKeyboardLayoutW(f"{HKL[lang] & 0xFFFF:08X}", 0)
    user32.PostMessageW(hwnd, WM_INPUTLANGCHANGEREQUEST, 0, HKL[lang])
    end = time.time() + 3
    while time.time() < end and layout_of(hwnd) != HKL[lang]:
        time.sleep(0.05)
    return layout_of(hwnd) == HKL[lang]


MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP = 0x2, 0x4


def click(x, y):
    """A click as a hand makes it: the pointer comes to rest on the spot first. Crest's windows let clicks through where no
    button is under the pointer, and find out where it is by looking every 16 to 50 ms (hit_test.rs): a pointer that jumps
    onto a button and clicks at once can click what is behind the bar."""
    pt = W.POINT()
    user32.GetCursorPos(ctypes.byref(pt))
    if (pt.x, pt.y) != (int(x), int(y)):
        # Comes in from the side in small steps, as a hand moves it: the bar turns solid under the pointer only after a look,
        # and its page hears the pointer arrive (the input button's hover) only from a move after that.
        user32.SetCursorPos(int(x) - 40, int(y))
        time.sleep(0.1)
        for k in range(1, 9):
            user32.SetCursorPos(int(x) - 40 + 5 * k, int(y))
            time.sleep(0.03)
        time.sleep(0.15)
    else:
        time.sleep(0.02)
    user32.mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
    user32.mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)


def key(vk, up=False):
    # With the key's scan code, as a keyboard sends it: input methods read it as well as the virtual key.
    user32.keybd_event(vk, user32.MapVirtualKeyW(vk, 0), 2 if up else 0, 0)


def clear_text(edit):
    """Empties Notepad's text. WM_SETTEXT itself: SetWindowText does not change a control in another app."""
    user32.SendMessageW(edit, WM_SETTEXT, 0, ctypes.c_wchar_p(""))


def type_keys(vks):
    for vk in vks:
        key(vk)
        key(vk, True)
        time.sleep(0.05)


# ---- the indicator, as the bar's page draws it ----

INDICATOR = """(() => {
  const m = document.querySelector('[data-ime-mode]');
  const any = m || document.querySelector('[aria-label*="Input"], [aria-label*="入力"]');
  if (!any) return null;
  const r = (m || any).getBoundingClientRect();
  const box = (any.closest('button,[role=button]') || any).getBoundingClientRect();
  return { mode: m ? m.textContent : null, x: r.left + r.width / 2, y: r.top + r.height / 2,
           box: [box.left, box.top, box.right, box.bottom], sx: window.screenX, sy: window.screenY, dpr: devicePixelRatio,
           font: m ? getComputedStyle(m).fontFamily : null, weight: m ? getComputedStyle(m).fontWeight : null,
           label: (any.closest('[aria-label]') || any).getAttribute('aria-label') };
})()"""


def indicator(bar):
    try:
        return bar.eval(INDICATOR)
    except Exception as e:
        say("indicator read failed:", e)
        return None


PROBE = """(() => {
  if (window.__probe === undefined) {
    window.__probe = [];
    window.__imeClicks = 0;
    const d = (e) => {
      const el = e.target instanceof Element ? e.target : null;
      return { t: e.type, ms: Math.round(performance.now()), on: el ? (el.tagName + '.' + String(el.className).slice(0, 40)) : String(e.target),
               mode: !!(el && el.closest('[data-ime-mode]')), button: el && el.closest('button') ? (el.closest('button').getAttribute('aria-label') || '').slice(0, 40) : null,
               detail: e.detail, x: e.clientX, y: e.clientY, prevented: e.defaultPrevented };
    };
    for (const t of ['pointerover', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'pointercancel', 'lostpointercapture']) {
      document.addEventListener(t, (e) => window.__probe.push(d(e)), true);
    }
    window.addEventListener('blur', () => window.__probe.push({ t: 'window blur', ms: Math.round(performance.now()) }));
    window.addEventListener('focus', () => window.__probe.push({ t: 'window focus', ms: Math.round(performance.now()) }));
    try {
      const ti = window.__TAURI_INTERNALS__;
      const inv = ti.invoke.bind(ti);
      ti.invoke = (cmd, ...rest) => { window.__probe.push({ t: 'invoke', cmd, ms: Math.round(performance.now()) }); if (cmd === 'taskbar_ime_toggle') window.__imeClicks++; return inv(cmd, ...rest); };
    } catch (e) { window.__probe.push({ t: 'no invoke wrap', err: String(e) }); }
  }
  return window.__imeClicks;
})()"""


def page_clicks(bar):
    """How many times the bar's page asked Crest to switch the input mode: whether a click reached the mode icon and counted as one."""
    try:
        return int(bar.eval(PROBE))
    except Exception:
        return -1


def page_events(bar):
    """What the bar's page saw since the last look: pointer and mouse events with their targets, the commands it sent."""
    try:
        return bar.eval("JSON.stringify((window.__probe || []).splice(0))")
    except Exception as e:
        return f"unread: {e}"


def at_point(bar, ind):
    """The element under the click point, as the page sees it."""
    try:
        return bar.eval(f"""(() => {{ const el = document.elementFromPoint({ind['x']}, {ind['y']});
          return el ? el.tagName + '.' + String(el.className).slice(0, 60) + (el.closest('[data-ime-mode]') ? ' [mode]' : '') : null; }})()""")
    except Exception as e:
        return f"unread: {e}"


def wait_mode(bar, want, wait=2.0):
    end = time.time() + wait
    got = None
    while time.time() < end:
        got = (indicator(bar) or {}).get("mode")
        if got == want:
            return got
        time.sleep(0.1)
    return got


def screen_point(ind):
    k = ind["dpr"]
    return (ind["sx"] + ind["x"]) * k, (ind["sy"] + ind["y"]) * k


def shot(ind, name):
    k = ind["dpr"]
    l, t, r, b = ind["box"]
    sx, sy = ind["sx"], ind["sy"]
    box = (int((sx + l) * k) - 30, int((sy + t) * k) - 10, int((sx + r) * k) + 30, int((sy + b) * k) + 10)
    img = ImageGrab.grab(bbox=box)
    img.save(os.path.join(OUT, f"{name}.png"))
    img.resize((img.width * 4, img.height * 4)).save(os.path.join(OUT, f"{name}-x4.png"))
    show_png(name)


def diagnose():
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json/version", timeout=3) as r:
            say("devtools version:", r.read()[:300])
    except Exception as e:
        say("devtools not reachable:", e)
    try:
        say("all targets:", json.dumps(json.load(urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json/list", timeout=3)))[:2000])
    except Exception as e:
        say("no target list:", e)
    out = subprocess.run(["powershell", "-NoProfile", "-Command",
                          "Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'crest|webview' } | ForEach-Object { $_.ProcessId.ToString() + ' ' + $_.CommandLine }"],
                         capture_output=True, text=True)
    say("processes:\n" + out.stdout[:6000])


def show_png(name):
    """The picture in the log too, as base64, for whoever cannot download the run's files."""
    import base64
    path = os.path.join(OUT, f"{name}.png")
    if os.path.exists(path):
        say(f"PNG {name} base64:", base64.b64encode(open(path, "rb").read()).decode())


SEED = """(() => {
      const s = JSON.parse(localStorage.getItem('notch:settings') || '{}');
      s.setup = { done: true };
      const t = s.taskbar || {};
      t.enabled = true;
      const z = t.zones || { left: [], center: ['start', 'apps'], right: ['tray', 'status', 'clock', 'crest'] };
      if (!Object.values(z).some((items) => items.includes('sys:input'))) z.right = ['sys:input', ...(z.right || [])];
      t.zones = z;
      s.taskbar = t;
      localStorage.setItem('notch:settings', JSON.stringify(s));
      // The page that writes gets no storage event of its own, so its settings store would keep the old copy in memory and write
      // it back at its next change (storeCore.ts): this event has it read the new one.
      window.dispatchEvent(new StorageEvent('storage', { key: 'notch:settings' }));
      const back = JSON.parse(localStorage.getItem('notch:settings'));
      if (!back.taskbar.enabled) return null;
      return JSON.stringify({ enabled: back.taskbar.enabled, right: back.taskbar.zones.right, keys: Object.keys(back).length });
    })()"""


# ---- the run ----

def start_crest():
    env = dict(os.environ, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=f"--remote-debugging-port={PORT}", RUST_BACKTRACE="1", CREST_TRACE_MSGS="1")
    err = open(os.path.join(OUT, "crest-stderr.txt"), "ab")
    return subprocess.Popen([EXE], env=env, stdout=err, stderr=err)


def main():
    crest = start_crest()
    say("crest pid", crest.pid)
    notch = page("tauri.localhost", wait=90)
    if not check(notch is not None, "Crest's page answers over DevTools"):
        diagnose()
        return crest
    say("pages:", [t["url"] for t in targets()])

    # The bar on, with Windows' input indicator in it, and the first-run setup counted done: as a user who added the button.
    # Tried on each of Crest's pages until one has its storage ready, and read back.
    # Seeded, read back after a pause (a later write by a page would show there), Crest started again: until the bar comes up,
    # three rounds at most.
    bar_up = False
    for round_ in range(3):
        seeded = None
        for attempt in range(40):
            for t in targets():
                try:
                    pg = Page(t)
                    where = pg.eval("JSON.stringify({ href: location.href, ready: document.readyState })")
                    seeded = pg.eval(SEED)
                    say(f"round {round_} seed try {attempt} on {where}: {seeded}")
                    if seeded:
                        break
                except Exception as e:
                    say("seed try failed:", e)
            if seeded:
                break
            time.sleep(1)
        check(seeded is not None, f"round {round_}: the bar and its input indicator turned on in Crest's settings")
        time.sleep(5)
        for t in targets():
            try:
                say(f"round {round_} settings 5 s later on {t['url']}:", Page(t).eval(
                    "(() => { try { const s = JSON.parse(localStorage.getItem('notch:settings')); return JSON.stringify({ enabled: s.taskbar && s.taskbar.enabled, setup: s.setup }); } catch (e) { return String(e); } })()"))
            except Exception as e:
                say("read back failed:", e)
        crest.kill()
        crest.wait()
        time.sleep(3)
        crest = start_crest()
        say(f"round {round_}: crest started again, pid", crest.pid)
        if page("taskbar.html", wait=40) is not None:
            bar_up = True
            break
        say(f"round {round_}: no bar; pages:", [t["url"] for t in targets()])
    check(bar_up, "the bar came up after the settings were written")
    say("pages after restart:", [t["url"] for t in targets()])

    notepad = subprocess.Popen(["notepad.exe"])
    hwnd = None
    for _ in range(50):
        hwnd = notepad_window(notepad.pid)
        if hwnd:
            break
        time.sleep(0.2)
    if not check(hwnd is not None, "Notepad opened"):
        return crest
    user32.ShowWindow(hwnd, 3)  # maximized: the work area left for the bar is visible in the screenshot too
    time.sleep(0.5)

    bar = page("taskbar.html", wait=30)
    if not check(bar is not None, "the bar's page is up"):
        return crest

    for lang in ("ja", "ko"):
        if not proc_alive(crest):
            break
        # Notepad in front with this language: a real click in its text, as a user would.
        r = W.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(r))
        click((r.left + r.right) / 2, (r.top + r.bottom) / 2)
        time.sleep(0.3)
        if not check(set_language(hwnd, lang), f"[{lang}] Notepad has the {lang} IME (layout {layout_of(hwnd):#010x})"):
            continue
        time.sleep(1.0)
        ind = None
        for _ in range(30):
            ind = indicator(bar)
            if ind and ind.get("mode"):
                break
            time.sleep(0.2)
        say(f"[{lang}] indicator:", json.dumps(ind, ensure_ascii=False))
        if not check(bool(ind and ind.get("mode")), f"[{lang}] the bar shows an input mode"):
            ImageGrab.grab().save(os.path.join(OUT, f"screen-{lang}-no-mode.png"))
            continue
        shot(ind, f"indicator-{lang}-before")
        x, y = screen_point(ind)
        say(f"[{lang}] clicking at {x:.0f},{y:.0f}; under it in the page: {at_point(bar, ind)}")
        page_clicks(bar)
        page_events(bar)

        state = ime_state(hwnd)
        check(state is not None, f"[{lang}] Notepad's IME answers ({state})")
        check(wait_mode(bar, expected_mode(lang, state)) == expected_mode(lang, state), f"[{lang}] indicator matches the IME before any click")
        want_lang = {"ja": "JPN", "ko": "KOR"}[lang]
        end = time.time() + 3.0
        label = ""
        while time.time() < end:
            label = (indicator(bar) or {}).get("label") or ""
            if want_lang in label:
                break
            time.sleep(0.2)
        check(want_lang in label, f"[{lang}] the bar shows the language in front ({label!r})")

        # A control for the typing check at the end: before any click, with the IME off, a plain key reaches Notepad's text and
        # can be read back. If this fails, the check at the end says nothing about Crest.
        edit = edit_child(hwnd)
        st = ime_state(hwnd)
        clear_text(edit)
        type_keys([0x42])
        time.sleep(0.5)
        say(f"[{lang}] typing control: Notepad's text window {edit}, foreground {front_name()}, focus {focus_class(hwnd)}")
        # The B key gives b with the input method off, ㅠ in Korean's Hangul mode (2-set); the mode is the one the run left it in.
        want = {"A": "b", "가": "ㅠ"}.get(expected_mode(lang, st) if st else None)
        if want:
            check(text_of(edit) == want, f"[{lang}] control: a key typed before any click reaches Notepad ({text_of(edit)!r}, mode {expected_mode(lang, st)})")
        else:
            say(f"[{lang}] typing control skipped: the IME is in {st}, where B starts a composition")

        for i in range(8):
            if not proc_alive(crest):
                break
            before = ime_state(hwnd)
            seen = [front_name()]
            counted = crest_toggles()
            click(x, y)
            for _ in range(6):
                time.sleep(0.1)
                seen.append(front_name() if proc_alive(crest) else "CREST GONE")
            say(f"[{lang}] slow click {i + 1}: front before and every 100 ms after: {seen}")
            check(all("Tauri" not in f and "CREST" not in f for f in seen), f"[{lang}] slow click {i + 1}: the bar never took the foreground")
            if i < 3:
                say(f"[{lang}] slow click {i + 1}: the page saw {page_events(bar)}")
            check(crest_toggles() == counted + 1, f"[{lang}] slow click {i + 1}: Crest got one switch from the bar's page")
            after = ime_state(hwnd)
            shown = wait_mode(bar, expected_mode(lang, after) if after else None)
            check(foreground_pid() == notepad.pid, f"[{lang}] slow click {i + 1}: Notepad keeps the keyboard")
            check(before is not None and after is not None and expected_mode(lang, before) != expected_mode(lang, after),
                  f"[{lang}] slow click {i + 1}: the IME switched ({before} -> {after})")
            check(after is not None and shown == expected_mode(lang, after), f"[{lang}] slow click {i + 1}: the bar shows {shown}, the IME is {expected_mode(lang, after) if after else None}")
            check(proc_alive(crest), f"[{lang}] slow click {i + 1}: Crest still runs")
            if i == 0:
                shot(indicator(bar) or ind, f"indicator-{lang}-after-click")

        # Fast clicks, 40 of them 30 to 120 ms apart: none may crash, and afterwards the bar and the IME agree.
        for i in range(40):
            click(x, y)
            time.sleep(0.03 + (i % 4) * 0.03)
        time.sleep(1.0)
        after = ime_state(hwnd)
        check(proc_alive(crest), f"[{lang}] 40 fast clicks: Crest still runs")
        check(after is not None, f"[{lang}] 40 fast clicks: Notepad's IME still answers")
        check(after is not None and wait_mode(bar, expected_mode(lang, after)) == expected_mode(lang, after), f"[{lang}] 40 fast clicks: the bar and the IME agree ({after})")

        # Clicks while the language changes under them.
        for i in range(12):
            set_language(hwnd, ["ja", "ko", "en"][i % 3])
            click(x, y)
            time.sleep(0.15)
        set_language(hwnd, lang)
        time.sleep(1.0)
        check(proc_alive(crest), f"[{lang}] clicks while the language changes: Crest still runs")
        after = ime_state(hwnd)
        check(after is not None and wait_mode(bar, expected_mode(lang, after)) == expected_mode(lang, after), f"[{lang}] after the language changes: the bar and the IME agree ({after})")

        # The IME still types: on, then 'a' Enter gives the language's letter in Notepad.
        edit = edit_child(hwnd)
        for _ in range(3):
            st = ime_state(hwnd)
            if st and expected_mode(lang, st) in ("あ", "가"):
                break
            click(x, y)
            time.sleep(0.6)
        clear_text(edit)
        type_keys([0x41, 0x0D] if lang == "ja" else [0x52, 0x4B, 0x0D])  # ja: a Enter -> あ; ko: r k Enter -> 가 (2-set)
        time.sleep(1.0)
        typed = text_of(edit)
        say(f"[{lang}] typing at the end: IME {ime_state(hwnd)}, foreground {front_name()}, focus {focus_class(hwnd)}, text {typed!r}")
        check(("あ" in typed) if lang == "ja" else ("가" in typed or "ㄱ" in typed), f"[{lang}] the IME still types after the clicks ({typed!r})")
        shot(indicator(bar) or ind, f"indicator-{lang}-end")

        # The language indicator beside the mode icon: it opens Windows' switcher (Win+Space, start.rs), the path the clicks took
        # before the mode icon was told apart by the pointer's place (runs 11 and 13 crashed on it). Three clicks, each closed.
        if lang == "ja" and proc_alive(crest):
            now = indicator(bar)
            say("language indicator, from the button's box:", now)
            # The mode icon is the button's left half (あ Ⓙ): the indicator is its right half, a quarter in from the right.
            spot = bool(now and now.get("mode") and (now["box"][2] - now["box"][0]) > 1.5 * 2 * (now["x"] - now["box"][0]))
            check(spot, "[ja] the bar shows the language indicator beside the mode icon")
            if spot:
                lx = (now["sx"] + now["box"][2] - (now["box"][2] - now["box"][0]) / 4) * now["dpr"]
                ly = (now["sy"] + now["y"]) * now["dpr"]
                for i in range(3):
                    shell_before = read_err().count("note taskbar_shell input")
                    click(lx, ly)
                    time.sleep(1.0)
                    say(f"[{lang}] indicator click {i + 1}: front {front_name() if proc_alive(crest) else 'CREST GONE'}")
                    check(read_err().count("note taskbar_shell input") == shell_before + 1, f"[{lang}] indicator click {i + 1}: Crest opened Windows' switcher")
                    check(proc_alive(crest), f"[{lang}] indicator click {i + 1}: Crest still runs")
                    if i == 0:
                        ImageGrab.grab().save(os.path.join(OUT, "screen-switcher.png"))
                    type_keys([0x1B])  # Escape closes the switcher
                    time.sleep(0.5)

    ImageGrab.grab().save(os.path.join(OUT, "screen-end.png"))
    notepad.kill()
    empty = None
    if proc_alive(crest) and bar is not None:
        # A control last: clicks on an empty part of the bar, away from every button, so a crash there is not the indicator's.
        empty = bar.eval("""(() => {
          for (const f of [0.08, 0.15, 0.25, 0.35, 0.45]) {
            const x = innerWidth * f, y = innerHeight / 2, el = document.elementFromPoint(x, y);
            if (el && !el.closest('button,[role=button],a,input')) return JSON.stringify({ x: screenX + x * devicePixelRatio, y: screenY + y * devicePixelRatio, el: el.tagName + '.' + el.className });
          }
          return null;
        })()""")
        say("empty spot on the bar:", empty)
        if empty:
            e = json.loads(empty)
            for i in range(3):
                click(e["x"], e["y"])
                time.sleep(1.0)
                check(proc_alive(crest), f"control: click {i + 1} on an empty part of the bar, Crest still runs")
    # Everything above is the test proper: its results are settled here, before the diagnostic below, which may end Crest.
    MAIN_END["alive"] = proc_alive(crest)
    MAIN_END["err_len"] = len(read_err())
    if MAIN_END["alive"] and bar is not None and empty:
        reproduce_old_trigger(crest, json.loads(empty))
    return crest


def crest_window(pid):
    """A visible top-level window of Crest: all of them are on its main thread, whose IME window is the one asked below."""
    found = []

    @ctypes.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)
    def each(hwnd, _):
        p = W.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(p))
        if p.value == pid and user32.IsWindowVisible(hwnd):
            found.append(hwnd)
        return True
    user32.EnumWindows(each, 0)
    return found[0] if found else None


def reproduce_old_trigger(crest, empty):
    """Diagnostic, not a pass/fail check: what the earlier build did while Crest's bar was in front, done from outside. It sends
    WM_IME_CONTROL reads to the IME window of Crest's main thread (the earlier build's mode thread did, every 200 ms) while
    clicks on an empty part of the bar keep the bar in front and repainting. If Crest dies with tao's flush_paint_messages
    assertion, that message is the trigger of the crash; if it lives, this proves nothing either way."""
    h = crest_window(crest.pid)
    ime = imm32.ImmGetDefaultIMEWnd(h) if h else None
    say(f"diagnostic: Crest window {h}, its IME window {ime}")
    if not ime:
        say("diagnostic: no IME window found, skipped")
        return
    stop = threading.Event()
    sent = [0, 0]

    def send():
        out = ctypes.c_size_t()
        while not stop.is_set():
            req = IMC_GETOPENSTATUS if sent[0] % 2 == 0 else IMC_GETCONVERSIONMODE
            ok = user32.SendMessageTimeoutW(ime, WM_IME_CONTROL, req, 0, SMTO_BLOCK | SMTO_ABORTIFHUNG, 60, ctypes.byref(out))
            sent[0] += 1
            sent[1] += 1 if ok else 0
            time.sleep(0.01)
    t = threading.Thread(target=send, daemon=True)
    t.start()
    start = time.time()
    died = None
    while time.time() - start < 40:
        click(empty["x"], empty["y"])
        for _ in range(4):
            time.sleep(0.1)
            if not proc_alive(crest):
                died = time.time() - start
                break
        if died is not None:
            break
    stop.set()
    t.join(2)
    say(f"diagnostic: {sent[0]} reads sent to Crest's own IME window, {sent[1]} answered; "
        + (f"Crest DIED after {died:.1f} s" if died is not None else "Crest still runs after 40 s"))
    time.sleep(1.0)
    tail = read_err()[MAIN_END["err_len"]:]
    say("diagnostic: Crest's output during it:\n" + tail[-60000:])


def read_err():
    return open(os.path.join(OUT, "crest-stderr.txt"), encoding="utf-8", errors="replace").read()


def crest_toggles():
    """How many switches Crest has taken from the bar's page, by its own record (taskbar/trace.rs, on in this test)."""
    return read_err().count("note taskbar_ime_toggle")


if __name__ == "__main__":
    crest = None
    try:
        crest = main()
    except Exception as e:
        import traceback
        say("ERROR", traceback.format_exc())
        FAILURES.append(f"the run itself failed: {e}")
    finally:
        try:
            ImageGrab.grab().save(os.path.join(OUT, "screen-final.png"))
        except Exception:
            pass
    err = read_err()
    if "alive" in MAIN_END:
        # The diagnostic after the test may end Crest on purpose: the test's own results are those from before it.
        check(MAIN_END["alive"], "Crest still runs at the end of the test")
        err = err[:MAIN_END["err_len"]]
    elif crest is not None:
        check(proc_alive(crest), "Crest still runs at the end")
    if crest is not None and proc_alive(crest):
        crest.kill()
    say("crest output during the test (last 60000):\n" + err[-60000:])
    check("panicked" not in err, "Crest printed no panic during the test")
    say(f"{len(FAILURES)} failure(s)")
    for f in FAILURES:
        say("  -", f)
    sys.exit(1 if FAILURES else 0)
