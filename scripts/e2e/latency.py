"""How long the taskbar's input indicator takes to show a change made from the keyboard, on a real Windows desktop (CI).

Measures only; changes nothing in Crest. With Notepad in front:
  1. Win+Space (Windows' next input language): from the Space key going down until the bar's language indicator shows the
     new language.
  2. Shift+CapsLock with the Japanese IME: what it changes in Notepad's IME, and from the key going down until the bar's input
     mode icon changes. The Hankaku/Zenkaku key is measured beside it, as a key known to switch あ ⇄ A.
Each change is timed three ways, from one loop: Windows' own state (Notepad's keyboard layout / IME), the bar's page (the
indicator's text in the DOM, read over DevTools) and the screen (pixels of the indicator, compared with before the key).

    python latency.py <crest.exe> <output folder>
"""

import base64
import json
import os
import statistics
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ime_indicator as e  # noqa: E402  (the same helpers, Crest started the same way; its own run is not started)
from PIL import ImageChops, ImageGrab  # noqa: E402

say, check, user32 = e.say, e.check, e.user32


def start_crest():
    """As the user runs it: without the message record the crash test turns on (CREST_TRACE_MSGS), which adds work to every
    message Crest's main thread handles."""
    env = dict(os.environ, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=f"--remote-debugging-port={e.PORT}")
    env.pop("CREST_TRACE_MSGS", None)
    err = open(os.path.join(e.OUT, "crest-stderr.txt"), "ab")
    return e.subprocess.Popen([e.EXE], env=env, stdout=err, stderr=err)


e.start_crest = start_crest
KEYUP, EXTENDED = 2, 1
VK_SHIFT, VK_CAPITAL, VK_SPACE, VK_LWIN, VK_KANJI = 0x10, 0x14, 0x20, 0x5B, 0x19
TIMEOUT = 4.0


def press(vk, up=False, ext=False):
    user32.keybd_event(vk, user32.MapVirtualKeyW(vk, 0), (KEYUP if up else 0) | (EXTENDED if ext else 0), 0)


def caps_on():
    return bool(user32.GetKeyState(VK_CAPITAL) & 1)


def lang_of(ind):
    label = (ind or {}).get("label") or ""
    # "Input language: JPN, Input mode: A" (the bar's own words, in Crest's language)
    return label.split(",")[0].split(":")[-1].strip() if label else None


def box_of(ind):
    k = ind["dpr"]
    l, t, r, b = ind["box"]
    sx, sy = ind["sx"], ind["sy"]
    return (int((sx + l) * k) - 4, int((sy + t) * k) - 2, int((sx + r) * k) + 4, int((sy + b) * k) + 2)


def png64(img):
    import io
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return base64.b64encode(buf.getvalue()).decode()


def trial(bar, hwnd, box, os_state, dom_value, act, name):
    os0, dom0 = os_state(), dom_value()
    img0 = ImageGrab.grab(bbox=box)
    got = {"os": None, "dom": None, "px": None}
    os1 = dom1 = None
    img1 = None
    gaps = []
    t0 = act()
    last = t0
    while time.perf_counter() - t0 < TIMEOUT and None in got.values():
        now = time.perf_counter()
        gaps.append(now - last)
        last = now
        if got["os"] is None:
            s = os_state()
            if s != os0:
                got["os"], os1 = time.perf_counter() - t0, s
        if got["dom"] is None:
            v = dom_value()
            if v != dom0:
                got["dom"], dom1 = time.perf_counter() - t0, v
        if got["px"] is None:
            img = ImageGrab.grab(bbox=box)
            if ImageChops.difference(img.convert("RGB"), img0.convert("RGB")).getbbox():
                got["px"], img1 = time.perf_counter() - t0, img
    ms = {k: (round(v * 1000) if v is not None else None) for k, v in got.items()}
    step = round(statistics.median(gaps) * 1000) if gaps else None
    say(f"{name}: {os0!r} -> {os1!r} (Windows {ms['os']} ms), page {dom0!r} -> {dom1!r} ({ms['dom']} ms), "
        f"screen {ms['px']} ms; one look every ~{step} ms")
    return {"name": name, "ms": ms, "from": [os0, dom0], "to": [os1, dom1], "step": step, "img0": img0, "img1": img1}


def summary(title, rows, key):
    vals = [r["ms"][key] for r in rows if r["ms"][key] is not None]
    miss = sum(1 for r in rows if r["ms"][key] is None)
    if not vals:
        return f"{title}: no change seen in {len(rows)} tries"
    return (f"{title}: n={len(vals)} min {min(vals)} ms, median {round(statistics.median(vals))} ms, max {max(vals)} ms"
            + (f", no change within {TIMEOUT:.0f} s in {miss}" if miss else ""))


def setup():
    crest = e.start_crest()
    say("crest pid", crest.pid)
    if not check(e.page("tauri.localhost", wait=90) is not None, "Crest's page answers over DevTools"):
        return crest, None, None
    for round_ in range(3):
        seeded = None
        for attempt in range(40):
            for t in e.targets():
                try:
                    seeded = e.Page(t).eval(e.SEED)
                    if seeded:
                        break
                except Exception as ex:
                    say("seed try failed:", ex)
            if seeded:
                break
            time.sleep(1)
        time.sleep(5)
        crest.kill()
        crest.wait()
        time.sleep(3)
        crest = e.start_crest()
        if e.page("taskbar.html", wait=40) is not None:
            break
    import subprocess
    notepad = subprocess.Popen(["notepad.exe"])
    hwnd = None
    for _ in range(50):
        hwnd = e.notepad_window(notepad.pid)
        if hwnd:
            break
        time.sleep(0.2)
    if not check(hwnd is not None, "Notepad opened"):
        return crest, None, None
    user32.ShowWindow(hwnd, 3)
    time.sleep(0.5)
    bar = e.page("taskbar.html", wait=30)
    check(bar is not None, "the bar's page is up")
    r = e.W.RECT()
    user32.GetWindowRect(hwnd, e.ctypes.byref(r))
    e.click((r.left + r.right) / 2, (r.top + r.bottom) / 2)
    time.sleep(0.3)
    # The pointer away from the bar, so no hover changes what the bar shows.
    user32.SetCursorPos((r.left + r.right) // 2, (r.top + r.bottom) // 3)
    return crest, bar, hwnd


def settle(bar, want_lang=None, wait=3.0):
    end = time.time() + wait
    ind = None
    while time.time() < end:
        ind = e.indicator(bar)
        if ind and (want_lang is None or lang_of(ind) == want_lang):
            return ind
        time.sleep(0.1)
    return ind


def main():
    crest, bar, hwnd = setup()
    if bar is None or hwnd is None:
        return crest
    say("Windows' input languages (Get-WinUserLanguageList order): the workflow step before prints them")

    # ---- 1. Win+Space ----
    e.set_language(hwnd, "ja")
    ind = settle(bar, "JPN")
    say("indicator before Win+Space:", json.dumps(ind, ensure_ascii=False))
    box = box_of(ind)
    lang_rows = []

    def win_space():
        press(VK_LWIN, ext=True)
        time.sleep(0.05)
        t0 = time.perf_counter()
        press(VK_SPACE)
        press(VK_SPACE, True)
        time.sleep(0.05)
        press(VK_LWIN, True, ext=True)
        return t0

    for i in range(10):
        if not e.proc_alive(crest):
            break
        time.sleep(1.5)
        row = trial(bar, hwnd, box, lambda: f"{e.layout_of(hwnd):#010x}", lambda: lang_of(e.indicator(bar)), win_space, f"Win+Space {i + 1}")
        row["front"] = e.front_name()
        say(f"  foreground after: {row['front']}")
        lang_rows.append(row)
        if i == 0 and row["img1"] is not None:
            say("PNG winspace-before base64:", png64(row["img0"].resize((row["img0"].width * 4, row["img0"].height * 4))))
            say("PNG winspace-after base64:", png64(row["img1"].resize((row["img1"].width * 4, row["img1"].height * 4))))
        time.sleep(1.0)
        # Settled: does the page end on the language Notepad has?
        end_ind = e.indicator(bar)
        say(f"  1 s later: Notepad {e.layout_of(hwnd):#010x}, bar {lang_of(end_ind)!r}")

    # ---- 2. Shift+CapsLock and Hankaku/Zenkaku with the Japanese IME ----
    e.set_language(hwnd, "ja")
    time.sleep(1.0)
    ind = settle(bar, "JPN")
    box = box_of(ind)
    mode_rows, kanji_rows = [], []

    def shift_caps():
        caps_before = caps_on()
        press(VK_SHIFT)
        time.sleep(0.03)
        t0 = time.perf_counter()
        press(VK_CAPITAL)
        press(VK_CAPITAL, True)
        time.sleep(0.03)
        press(VK_SHIFT, True)
        shift_caps.caps = (caps_before, None)
        return t0

    def kanji():
        t0 = time.perf_counter()
        press(VK_KANJI)
        press(VK_KANJI, True)
        return t0

    ime = lambda: e.ime_state(hwnd)  # noqa: E731
    mode = lambda: (e.indicator(bar) or {}).get("mode")  # noqa: E731
    for i in range(8):
        if not e.proc_alive(crest):
            break
        time.sleep(1.5)
        row = trial(bar, hwnd, box, ime, mode, shift_caps, f"Shift+CapsLock {i + 1}")
        row["caps"] = (shift_caps.caps[0], caps_on())
        say(f"  CapsLock light: {row['caps'][0]} -> {row['caps'][1]}; IME now {ime()!r}, bar {mode()!r}")
        mode_rows.append(row)
    if caps_on():
        press(VK_CAPITAL)
        press(VK_CAPITAL, True)
        time.sleep(0.2)
        say(f"CapsLock turned back off: {caps_on()}")
    for i in range(8):
        if not e.proc_alive(crest):
            break
        time.sleep(1.5)
        row = trial(bar, hwnd, box, ime, mode, kanji, f"Hankaku/Zenkaku {i + 1}")
        kanji_rows.append(row)
        if i == 0 and row["img1"] is not None:
            say("PNG mode-before base64:", png64(row["img0"].resize((row["img0"].width * 4, row["img0"].height * 4))))
            say("PNG mode-after base64:", png64(row["img1"].resize((row["img1"].width * 4, row["img1"].height * 4))))

    say("==== RESULTS ====")
    for title, rows in (("Win+Space -> language indicator", lang_rows), ("Shift+CapsLock -> mode icon", mode_rows),
                        ("Hankaku/Zenkaku -> mode icon", kanji_rows)):
        say(summary(f"{title}, Windows' own state", rows, "os"))
        say(summary(f"{title}, the bar's page", rows, "dom"))
        say(summary(f"{title}, the screen", rows, "px"))
        say(f"{title}: per try (Windows/page/screen ms): " + "; ".join(f"{r['ms']['os']}/{r['ms']['dom']}/{r['ms']['px']}" for r in rows))
    check(e.proc_alive(crest), "Crest still runs after the measurements")
    return crest


if __name__ == "__main__":
    crest = None
    try:
        crest = main()
    except Exception:
        import traceback
        say("ERROR", traceback.format_exc())
        e.FAILURES.append("the run itself failed")
    err = e.read_err()
    say("crest output (last 4000):\n" + err[-4000:])
    check("panicked" not in err, "Crest printed no panic")
    if crest is not None and e.proc_alive(crest):
        crest.kill()
    say(f"{len(e.FAILURES)} failure(s)")
    sys.exit(1 if e.FAILURES else 0)
