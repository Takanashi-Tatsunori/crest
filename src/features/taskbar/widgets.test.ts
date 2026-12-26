import { test } from "node:test";
import assert from "node:assert/strict";
import { PART_IDS, type PartId } from "../../notch/row/parts.ts";
import { DEFAULT_OFF, TOOL_IDS } from "../../settings/tools.ts";
import { TASKBAR_DEFAULTS, TOOL_BUTTONS, type BarItem, type Zone } from "./model.ts";
import { statusPill } from "./statusModel.ts";
import { SLIDE_KEEP_MS, addWidget, addableSys, addableTools, applyChoice, chosenChoice, privacyOnBar, privacyParts, clockHasSeconds, barPartsFor, barSources, barWidgets, hasWidgetMenu, imeClickCounts, imeFont, imeMenuKeeps, imeRowMark, onModeIcon, isSys, isTool, isWidget, methodShort, pillWidget, previewInk, removeWidget, shownZones, sourcesAfter, sysPrimaryOnly, todoOnBar, toolOf, toolShown, trashable, variantKey, weatherWanted, widgetChoices, widgetPanel, widgetScale, widgetTool, widgetWidth } from "./widgets.ts";

test("a widget's preview wears the bar's ink: Dark's under Liquid Glass + whatever the surface, the closed notch's on Notch, the theme's otherwise", () => {
  const dark = { "--color-label": "white", "--theme-accent": "blue" }, closed = { "--color-label": "white", "--accent": "red" };
  assert.deepEqual(previewInk("plus", "theme", closed, dark), { ...dark, "--accent": "blue" });
  assert.deepEqual(previewInk("plus", "notch", undefined, dark), { ...dark, "--accent": "blue" });
  assert.equal(previewInk("crest", "notch", closed, dark), closed);
  assert.equal(previewInk("crest", "theme", closed, dark), undefined);
});

test("a widget opens its tool; the clock, the disk widget, the time progress, the date, the crypto widget, the microphone, the stopwatch, Device batteries, Keep awake, Unread, Revenue and Cloudflare have none", () => {
  // The clock's panel, the drives, the coin's week and the Bluetooth page are the bar's own panels; the microphone's click mutes, the
  // stopwatch's starts and pauses, Keep awake's turns it on or off, Unread's opens an app, Revenue's and Cloudflare's their dashboards.
  const none: readonly PartId[] = ["clock", "disk", "progress", "date", "crypto", "mic", "stopwatch", "bluetooth", "keepawake", "unread", "revenue", "cloudflare"];
  const tools: Record<Exclude<PartId, "clock" | "disk" | "progress" | "date" | "crypto" | "mic" | "stopwatch" | "bluetooth" | "keepawake" | "unread" | "revenue" | "cloudflare">, string> = {
    title: "media", equalizer: "media", timer: "timer", rings: "usage", readings: "system", script: "notices", downloads: "shelf", weather: "weather", calendar: "calendar", discord: "discord", github: "github", leetcode: "leetcode",
    processes: "system", battery: "system", todo: "todos", note: "notes", currency: "convert", world: "clocks",
    temps: "system", screentime: "screentime", timeline: "screentime", wallpaper: "wallpapers",
  };
  for (const id of PART_IDS) assert.equal(widgetTool(id), none.includes(id) ? null : tools[id as keyof typeof tools], id);
  assert.ok(isWidget("clock") && !isWidget("apps") && !isWidget("crest"));
});

test("widgets grow and shrink with the icons, and by their own size against them", () => {
  assert.equal(widgetScale(44, 24, 100), 1);
  assert.equal(widgetScale(64, 40, 100), 40 / 24);
  assert.equal(widgetScale(32, 24, 100), 20 / 24);
  assert.equal(widgetScale(44, 24, 125), 1.25);
  // Three quarters at least, where the row's text is 9 px; icons already smaller keep their own scale.
  assert.equal(widgetScale(44, 24, 75), 0.75);
  assert.equal(widgetScale(44, 16, 75), 16 / 24);
  assert.equal(widgetScale(44, 16, 125), ((16 / 24) * 125) / 100);
  // Never larger than the largest icons the bar's height can draw.
  assert.equal(widgetScale(32, 24, 125), 20 / 24);
  assert.equal(widgetScale(44, 32, 125), 32 / 24);
});

test("weather and hardware sit in Stato's pill off Tiles, as wide as their content and the pill's two sides", () => {
  assert.equal(pillWidget("weather", false), true);
  assert.equal(pillWidget("readings", false), true);
  assert.equal(pillWidget("weather", true), false);
  assert.equal(pillWidget("clock", false), false);
  assert.equal(pillWidget("title", false), false);
  // Without the pill a button keeps 8 px each side; in it, the pill's own sides: 14, 20 and 30 px at 32, 44 and 64 px.
  assert.equal(widgetWidth(48, 1, null), 64);
  assert.equal(widgetWidth(47, 1, null), 64);
  assert.equal(widgetWidth(48, 1, statusPill(44).pad), 68);
  assert.equal(widgetWidth(48, 20 / 24, statusPill(32).pad), 54);
  assert.equal(widgetWidth(48, 1, statusPill(64).pad), 78);
});

test("an added widget goes last in its zone, before the Crest button at its end", () => {
  const z = TASKBAR_DEFAULTS.zones;
  assert.deepEqual(addWidget(z, "timer", "right").right, ["weather", "tray", "status", "clock", "timer", "crest"]);
  assert.deepEqual(addWidget(z, "timer", "left").left, ["timer"]);
  assert.deepEqual(addWidget({ ...z, right: ["crest", "weather"] }, "timer", "right").right, ["crest", "weather", "timer"]);
  assert.deepEqual(addWidget(z, "clock", "left"), z);
});

test("a removed widget leaves the bar", () => {
  assert.deepEqual(removeWidget(TASKBAR_DEFAULTS.zones, "clock").right, ["weather", "tray", "status", "crest"]);
  assert.deepEqual(barWidgets(TASKBAR_DEFAULTS.zones), ["weather", "clock"]);
});

test("the stores run the bar's widgets while it shows, only Discord while it hides, none while it is off", () => {
  const widgets: PartId[] = ["weather", "discord", "clock"];
  assert.deepEqual(barPartsFor(widgets, true, true), widgets);
  assert.deepEqual(barPartsFor(widgets, true, false), ["discord"]);
  assert.deepEqual(barPartsFor(["weather", "clock"], true, false), []);
  assert.deepEqual(barPartsFor(widgets, false, true), []);
  assert.deepEqual(barPartsFor(widgets, false, false), []);
});

test("the notch captures the audio for a bar's Now Playing panel as for the equalizer widget, once", () => {
  assert.deepEqual(barSources(["weather", "clock"], false), ["weather", "clock"]);
  assert.deepEqual(barSources(["weather", "clock"], true), ["weather", "clock", "equalizer"]);
  assert.deepEqual(barSources(["equalizer", "title"], true), ["equalizer", "title"]);
  assert.deepEqual(barSources([], true), ["equalizer"]);
});

test("the clock's Time and weather and the date's week run the weather's source while they are on the bar", () => {
  assert.equal(weatherWanted(["clock"], { clock: "weather" }), true);
  assert.equal(weatherWanted(["date"], { date: "week" }), true);
  assert.equal(weatherWanted(["clock"], { clock: "flip" }), false);
  assert.equal(weatherWanted(["date"], { date: "sheet" }), false);
  assert.equal(weatherWanted(["title"], { clock: "weather", date: "week" }), false);
  assert.equal(weatherWanted(["clock", "date"], "x"), false);
  assert.deepEqual(barSources(["clock"], false, true), ["clock", "weather"]);
  assert.deepEqual(barSources(["weather", "clock"], false, true), ["weather", "clock"]);
  assert.deepEqual(barSources(["title"], false, false), ["title"]);
  assert.deepEqual(barSources(["clock"], true, true), ["clock", "equalizer", "weather"]);
});

test("the tray can be added back like a widget", () => {
  const zones: Record<Zone, BarItem[]> = { left: [], center: ["start", "apps"], right: ["clock", "crest"] };
  assert.deepEqual(addWidget(zones, "tray", "right").right, ["clock", "tray", "crest"]);
  assert.equal(addWidget(TASKBAR_DEFAULTS.zones, "tray", "left"), TASKBAR_DEFAULTS.zones);
});

test("Windows' buttons are the sixteen the bar knows, Windows widgets, the input language, privacy, the Recycle Bin, Eject and the hotspot on the main bar only, offered while off the bar", () => {
  assert.equal(isSys("sys:search"), true);
  assert.equal(isSys("sys:nope"), false);
  assert.equal(isSys("search"), false);
  assert.equal(isSys("tool:notes"), false);
  assert.deepEqual((["sys:search", "sys:taskview", "sys:widgets", "sys:desktop", "sys:input", "sys:privacy"] as const).filter(sysPrimaryOnly), ["sys:widgets", "sys:input", "sys:privacy"]);
  const zones: Record<Zone, BarItem[]> = { left: ["sys:taskview"], center: ["start", "apps"], right: ["crest"] };
  assert.deepEqual(addableSys(zones), ["sys:search", "sys:widgets", "sys:desktop", "sys:input", "sys:privacy", "sys:recycle", "sys:theme", "sys:keyboard", "sys:notifications", "sys:dnd", "sys:recent", "sys:searchbox", "sys:deskicons", "sys:eject", "sys:hotspot"]);
  for (const id of ["sys:recycle", "sys:eject", "sys:hotspot"] as const) assert.equal(sysPrimaryOnly(id), true, id);
  for (const id of ["sys:theme", "sys:keyboard", "sys:notifications", "sys:dnd", "sys:recent", "sys:searchbox", "sys:deskicons"] as const) assert.equal(sysPrimaryOnly(id), false, id);
  assert.deepEqual(addWidget(zones, "sys:desktop", "right").right, ["sys:desktop", "crest"]);
  assert.deepEqual(addableSys({ left: ["sys:search", "sys:taskview", "sys:widgets"], center: ["sys:desktop"], right: ["sys:input", "sys:privacy", "sys:recycle", "sys:theme", "sys:keyboard", "sys:notifications", "sys:dnd", "sys:recent", "sys:searchbox", "sys:deskicons", "sys:eject", "sys:hotspot"] }), []);
});

test("the privacy button polls only while on the bar, and shows the microphone, the camera and the location in that order", () => {
  const on = { ...TASKBAR_DEFAULTS, enabled: true };
  assert.equal(privacyOnBar(on), false);
  assert.equal(privacyOnBar({ ...on, zones: { ...on.zones, left: ["sys:privacy"] } }), true);
  assert.equal(privacyOnBar({ ...on, enabled: false, zones: { ...on.zones, left: ["sys:privacy"] } }), false);
  assert.equal(todoOnBar(on), false);
  assert.equal(todoOnBar({ ...on, zones: { ...on.zones, right: ["todo"] } }), true);
  assert.equal(todoOnBar({ ...on, enabled: false, zones: { ...on.zones, right: ["todo"] } }), false);
  assert.deepEqual(privacyParts({ mic: true, camera: true, screen: true, location: true }), ["mic", "camera", "location"]);
  assert.deepEqual(privacyParts({ mic: false, camera: false, screen: true, location: true }), ["location"]);
});

test("an input method's short name tells apart the ones that share a language (#99)", () => {
  // Chinese names by their first two characters, without Microsoft's own prefix or the generic "input method".
  assert.equal(methodShort("微软拼音"), "拼音");
  assert.equal(methodShort("微软五笔"), "五笔");
  assert.equal(methodShort("微信输入法"), "微信");
  assert.equal(methodShort("搜狗拼音输入法"), "搜狗");
  assert.equal(methodShort("中州韻"), "中州");
  assert.equal(methodShort("QQ拼音输入法"), "QQ");
  // Latin names by their first word's first three letters, upper case as the language over it.
  assert.equal(methodShort("Microsoft Pinyin"), "PIN");
  assert.equal(methodShort("WeChat Input"), "WEC");
  assert.equal(methodShort("Microsoft IME"), "MIC");
  assert.equal(methodShort("Microsoft 입력기"), "MIC");
  assert.equal(methodShort(" Rime "), "RIM");
  assert.equal(methodShort(""), "");
});

test("Stato can be added back like the tray", () => {
  const zones: Record<Zone, BarItem[]> = { left: [], center: ["start", "apps"], right: ["clock", "crest"] };
  assert.deepEqual(addWidget(zones, "status", "right").right, ["clock", "status", "crest"]);
  assert.deepEqual(removeWidget(TASKBAR_DEFAULTS.zones, "status").right, ["weather", "tray", "clock", "crest"]);
});

test("the bar's sources run through a slide's first 30 s and stop at once when its window hides", () => {
  const up = { shown: true, slid: false }, down = { shown: true, slid: true };
  const hidden = { shown: false, slid: false }, hiddenDown = { shown: false, slid: true };
  assert.equal(SLIDE_KEEP_MS, 30_000);
  assert.equal(sourcesAfter(up, down), "keep"); // a slide starts: running for SLIDE_KEEP_MS, then resting
  assert.equal(sourcesAfter(down, up), "run");
  assert.equal(sourcesAfter(up, hidden), "rest"); // a full-screen app or the hide hotkey: at once
  assert.equal(sourcesAfter(down, hiddenDown), "rest"); // hidden while slid: at once, the slide's wait cut short
  assert.equal(sourcesAfter(hiddenDown, down), "rest"); // shown again but still slid: no slide started
  assert.equal(sourcesAfter(hidden, up), "run");
  assert.equal(sourcesAfter(down, down), null); // nothing changed: as they are, the wait going on
});

const switches = [{ id: "clipboard", enabled: false }, { id: "ask", enabled: true }, { id: "notes", enabled: false }];

test("a tool button shows while its tool can open, and the bar draws only those", () => {
  assert.equal(toolShown("notes", switches), true); // the panel's, off in the notch
  assert.equal(toolShown("ask", switches), true);
  assert.equal(toolShown("clipboard", switches), false); // the notch would open another tool
  assert.equal(toolShown("vault", switches), false); // missing from the list counts as off
  assert.equal(toolShown("trading", switches), true); // the panel's too, missing from the list
  assert.equal(toolShown("ask", [{ id: "ask", enabled: false }]), false); // the notch records the clipboard for Ask only while it is on
  assert.equal(toolShown("find", switches), true); // a page, no switch
  assert.equal(toolShown("xyz", switches), false); // an id that skipped normalizeZones (storeCore.ts:51-57 hands over raw JSON)
  const zones: Record<Zone, BarItem[]> = { left: ["tool:clipboard", "tool:ask"], center: ["start", "apps"], right: ["tool:notes", "weather", "crest"] };
  assert.deepEqual(shownZones(zones, switches), { left: ["tool:ask"], center: ["start", "apps"], right: ["tool:notes", "weather", "crest"] });
});

test("Add tool offers the tools not on the bar, those of the notch only while on there", () => {
  const offered = addableTools({ left: ["tool:ask"], center: ["start", "apps"], right: ["crest"] }, switches);
  assert.equal(offered.includes("ask"), false);
  assert.equal(offered.includes("clipboard"), false);
  assert.ok(offered.includes("notes") && offered.includes("media") && offered.includes("find"));
  const factory = TOOL_IDS.map((id) => ({ id, enabled: !DEFAULT_OFF.has(id) }));
  // Wallpapers, off in the notch by default, opens in the panel all the same.
  assert.equal(addableTools(TASKBAR_DEFAULTS.zones, factory).length, 25);
  assert.ok(addableTools(TASKBAR_DEFAULTS.zones, factory).includes("wallpapers"));
  assert.ok(addableTools(TASKBAR_DEFAULTS.zones, factory).every((id) => TOOL_BUTTONS.includes(id)));
});

test("a tool button is added and taken off like a widget, apart from the widget of a similar id", () => {
  const z = TASKBAR_DEFAULTS.zones;
  assert.deepEqual(addWidget(z, "tool:media", "right").right, ["weather", "tray", "status", "clock", "tool:media", "crest"]);
  assert.deepEqual(removeWidget(addWidget(z, "tool:media", "right"), "tool:media"), z);
  assert.ok(isTool("tool:media") && !isTool("media") && !isTool("timer"));
  assert.equal(toolOf("tool:find"), "find");
  assert.deepEqual(barWidgets(addWidget(z, "tool:media", "left")), ["weather", "clock"]);
});

test("the clock's versions: time and date, time alone, analog, flip, segments, time and weather, and two zones only with a zone in Clocks", () => {
  assert.deepEqual(widgetChoices("clock", false), [{ variant: "digital", date: true }, { variant: "digital", date: false }, { variant: "analog" }, { variant: "flip" }, { variant: "segment" }, { variant: "weather" }]);
  assert.deepEqual(widgetChoices("clock", true).slice(-2), [{ variant: "weather" }, { variant: "zones" }]);
  const versions = (id: PartId) => widgetChoices(id, false).map((c) => c.variant);
  assert.deepEqual(versions("weather"), ["temp", "icon", "condition", "hours", "details", "forecast", "sun"]);
  assert.deepEqual(versions("readings"), ["dials", "bars", "line", "net"]);
  assert.deepEqual(versions("title"), ["text", "play", "cover", "disc", "track"]);
  assert.deepEqual(versions("processes"), ["cpu", "ram"]);
  assert.deepEqual(versions("battery"), ["ring", "cells", "gauge", "dots", "classic"]);
  assert.deepEqual(versions("crypto"), ["coin", "stock", "portfolio"]);
  assert.deepEqual(versions("mic"), ["mic", "both"]);
  assert.deepEqual(versions("progress"), ["day", "month", "year"]);
  assert.deepEqual(versions("date"), ["fulldate", "sheet", "week"]);
  // World time draws from the Clocks tool's zones and offers both versions with or without one; without one it shows its icon.
  assert.deepEqual(widgetChoices("world", false), widgetChoices("world", true));
  assert.deepEqual(versions("world"), ["world", "cities"]);
  assert.deepEqual(versions("temps"), ["history", "fans"]);
  assert.deepEqual(versions("bluetooth"), ["lowest", "devices"]);
  assert.deepEqual(versions("keepawake"), ["icon", "left"]);
  assert.deepEqual(versions("unread"), ["badge", "each"]);
  assert.deepEqual(versions("screentime"), ["total", "apps", "hourly"]);
  assert.deepEqual(versions("timeline"), ["fullday", "ahead"]);
  assert.deepEqual(versions("wallpaper"), ["thumb", "keys"]);
  assert.deepEqual(versions("revenue"), ["today", "month", "mrr"]);
  assert.deepEqual(versions("cloudflare"), ["visits", "traffic", "workers"]);
  assert.deepEqual(widgetChoices("equalizer", true), [{ variant: null }]);
});

test("the chosen version is the saved one, the clock's digital ones by its date, two zones without a zone back on the digital clock", () => {
  assert.equal(chosenChoice("clock", {}, true, false), 0);
  assert.equal(chosenChoice("clock", {}, false, false), 1);
  assert.equal(chosenChoice("clock", { clock: "analog" }, true, false), 2);
  assert.equal(chosenChoice("clock", { clock: "zones" }, true, true), 6);
  assert.equal(chosenChoice("clock", { clock: "flip" }, true, false), 3);
  assert.equal(chosenChoice("clock", { clock: "segment" }, false, true), 4);
  assert.equal(chosenChoice("clock", { clock: "weather" }, true, false), 5);
  // A date or cities saved on the clock by a copy that offered them there draws the digital clock.
  assert.equal(chosenChoice("clock", { clock: "week" }, false, true), 1);
  assert.equal(chosenChoice("clock", { clock: "zones" }, false, false), 1);
  assert.equal(chosenChoice("weather", { weather: "hours" }, true, false), 3);
  assert.equal(chosenChoice("weather", "x", true, false), 0);
  assert.equal(chosenChoice("title", {}, true, false), 0);
  assert.equal(chosenChoice("weather", { weather: "sun" }, true, false), 6);
  assert.equal(chosenChoice("title", { title: "disc" }, true, false), 3);
  assert.equal(chosenChoice("progress", { progress: "year" }, true, false), 2);
  assert.equal(chosenChoice("progress", { progress: "week" }, true, false), 0);
  assert.equal(chosenChoice("date", { date: "week" }, true, false), 2);
  assert.equal(chosenChoice("world", { world: "cities" }, true, false), 1);
});

test("picking a version writes the version, and the clock's digital ones its date, nothing else", () => {
  const cur = { variants: { weather: "hours", clock: "analog" }, clock: { date: true, seconds: true } } as const;
  assert.deepEqual(applyChoice(cur, "clock", { variant: "digital", date: false }), { variants: { weather: "hours" }, clock: { date: false, seconds: true } });
  assert.deepEqual(applyChoice(cur, "clock", { variant: "zones" }), { variants: { weather: "hours", clock: "zones" } });
  assert.deepEqual(applyChoice(cur, "weather", { variant: "icon" }), { variants: { weather: "icon", clock: "analog" } });
  assert.deepEqual(applyChoice(cur, "equalizer", { variant: null }), {});
  assert.deepEqual(applyChoice({ variants: {}, clock: { date: true, seconds: false } }, "progress", { variant: "month" }), { variants: { progress: "month" } });
  // Another window may hand over raw JSON without variants (storeCore.ts:51-57): the pick still works.
  assert.deepEqual(applyChoice({ variants: undefined as never, clock: { date: true, seconds: false } }, "clock", { variant: "digital", date: false }), { variants: {}, clock: { date: false, seconds: false } });
  assert.deepEqual(applyChoice({ variants: "x" as never, clock: { date: true, seconds: false } }, "weather", { variant: "icon" }), { variants: { weather: "icon" } });
});

test("a pick writes only what differs from the saved settings, so Two time zones saved without a zone gives way to the digital clock shown", () => {
  const clock = { date: true, seconds: false };
  // Shown as Time and date (no zone), saved as Two time zones: picking what is shown saves it.
  assert.deepEqual(applyChoice({ variants: { clock: "zones" }, clock }, "clock", { variant: "digital", date: true }), { variants: {}, clock });
  // Saved as shown: nothing to write.
  assert.deepEqual(applyChoice({ variants: {}, clock }, "clock", { variant: "digital", date: true }), {});
  assert.deepEqual(applyChoice({ variants: { weather: "hours" }, clock }, "weather", { variant: "hours" }), {});
});

test("only the digital clock has seconds to switch: not Analog, not Two time zones while a zone draws them", () => {
  assert.equal(clockHasSeconds({}, false), true);
  assert.equal(clockHasSeconds({ clock: "analog" }, true), false);
  assert.equal(clockHasSeconds({ clock: "zones" }, true), false);
  // Without a zone the bar draws the digital clock for Two time zones.
  assert.equal(clockHasSeconds({ clock: "zones" }, false), true);
  assert.equal(clockHasSeconds("x", true), true);
  for (const clock of ["flip", "segment", "weather"]) assert.equal(clockHasSeconds({ clock }, false), false, clock);
  assert.equal(clockHasSeconds({ clock: "cities" }, true), true);
});

test("the title, the stopwatch, the next to-do, Keep awake, Unread and the wallpaper have a right-click menu of their own over the Crest menu's rows", () => {
  assert.deepEqual(PART_IDS.filter(hasWidgetMenu), ["title", "stopwatch", "todo", "keepawake", "unread", "wallpaper"]);
});

test("the disk widget, every bar's clock, the time progress, the date, the crypto widget and Device batteries open panels of the bar's own", () => {
  assert.equal(widgetPanel("disk"), "disks");
  // On every monitor's bar: Crest's Notices over its Calendar, over that bar (#113).
  assert.equal(widgetPanel("clock"), "clock");
  assert.equal(widgetPanel("progress"), "clock");
  assert.equal(widgetPanel("date"), "clock");
  assert.equal(widgetPanel("crypto"), "crypto");
  assert.equal(widgetPanel("bluetooth"), "quick");
  assert.deepEqual(PART_IDS.filter((id) => widgetPanel(id) !== null), ["clock", "disk", "progress", "date", "crypto", "bluetooth"]);
  for (const id of PART_IDS) if (widgetPanel(id)) assert.equal(widgetTool(id), null, id);
});

test("the arrows move through a widget's versions and wrap, mirrored right to left", () => {
  assert.equal(variantKey("ArrowRight", 0, 4, false), 1);
  assert.equal(variantKey("ArrowDown", 3, 4, false), 0);
  assert.equal(variantKey("ArrowLeft", 0, 4, false), 3);
  assert.equal(variantKey("ArrowUp", 1, 4, false), 0);
  assert.equal(variantKey("ArrowRight", 0, 4, true), 3);
  assert.equal(variantKey("ArrowLeft", 0, 4, true), 1);
  assert.equal(variantKey("Home", 2, 4, false), 0);
  assert.equal(variantKey("End", 0, 4, false), 3);
  assert.equal(variantKey("Enter", 0, 4, false), undefined);
});

test("the trash takes widgets, tool buttons, Windows buttons, Stato and the Crest button, never the tray, Start or the apps", () => {
  for (const id of ["clock", "weather", "disk", "tool:media", "sys:recycle", "sys:search", "status", "crest"]) assert.equal(trashable(id), true, id);
  for (const id of ["tray", "start", "apps"]) assert.equal(trashable(id), false, id);
});

test("the Crest button taken off goes back at the end of its zone, and without it a widget goes last", () => {
  const z = TASKBAR_DEFAULTS.zones, off = removeWidget(z, "crest");
  assert.deepEqual(off.right, ["weather", "tray", "status", "clock"]);
  assert.deepEqual(addWidget(off, "crest", "right"), z);
  assert.deepEqual(addWidget(off, "timer", "right").right, ["weather", "tray", "status", "clock", "timer"]);
});

test("a tool button or a Windows button dropped on the trash leaves every zone as Remove does, and Add puts it back last before the Crest button", () => {
  const z = TASKBAR_DEFAULTS.zones;
  const on: Record<Zone, BarItem[]> = { ...z, left: ["tool:media"], center: [...z.center, "sys:search"] };
  const off = removeWidget(removeWidget(on, "tool:media"), "sys:search");
  assert.deepEqual(off, z);
  assert.deepEqual(addWidget(off, "tool:media", "right").right, ["weather", "tray", "status", "clock", "tool:media", "crest"]);
  assert.deepEqual(addWidget(off, "sys:search", "right").right, ["weather", "tray", "status", "clock", "sys:search", "crest"]);
});

test("Search added beside Start goes right after it, elsewhere at the end", () => {
  const zones: Record<Zone, BarItem[]> = { left: [], center: ["start", "apps"], right: ["clock", "crest"] };
  assert.deepEqual(addWidget(zones, "sys:search", "center").center, ["start", "sys:search", "apps"]);
  assert.deepEqual(addWidget(zones, "sys:search", "right").right, ["clock", "sys:search", "crest"]);
  assert.deepEqual(addWidget(zones, "sys:recycle", "center").center, ["start", "apps", "sys:recycle"]);
});

test("the input language's glyphs are drawn in the language's own Windows UI font", () => {
  assert.equal(imeFont("JPN", "JP").tag, "ja");
  assert.match(imeFont("JPN", "JP").family, /^"Segoe UI Variable Text", "Segoe UI", "Yu Gothic UI"/);
  assert.equal(imeFont("KOR", "KR").tag, "ko");
  assert.match(imeFont("KOR", "KR").family, /"Malgun Gothic"/);
  assert.equal(imeFont("ZHO", "CN").tag, "zh-Hans");
  assert.match(imeFont("ZHO", "CN").family, /"Microsoft YaHei UI"/);
  assert.equal(imeFont("ZHO", "TW").tag, "zh-Hant");
  assert.match(imeFont("ZHO", "HK").family, /"Microsoft JhengHei UI"/);
  assert.deepEqual(imeFont("ENG", "US"), { tag: "", family: '"Segoe UI Variable Text", "Segoe UI", sans-serif' });
});

test("clicks on the input mode icon close together count once", () => {
  assert.equal(imeClickCounts(null, 1000), true);
  assert.equal(imeClickCounts(1000, 1100), false);
  assert.equal(imeClickCounts(1000, 1350), true);
  // A clock set back does not stop the icon for good.
  assert.equal(imeClickCounts(5000, 1000), true);
});

test("a click is on the input mode icon by where the pointer is, the icon's box only", () => {
  const box = { left: 10, right: 40, top: 0, bottom: 48 };
  assert.equal(onModeIcon(box, 10, 20), true);
  assert.equal(onModeIcon(box, 39.5, 47), true);
  // The language indicator beside it, and outside the bar.
  assert.equal(onModeIcon(box, 40, 20), false);
  assert.equal(onModeIcon(box, 5, 20), false);
  assert.equal(onModeIcon(box, 20, 48), false);
  // No mode icon: never on it.
  assert.equal(onModeIcon(null, 20, 20), false);
});

test("a picker row draws Windows' mark for its input method, else the language over its region", () => {
  assert.deepEqual(imeRowMark({ lang: "JPN", region: "JP", method: "Microsoft IME", glyph: "Ⓙ" }), { ring: "J" });
  assert.deepEqual(imeRowMark({ lang: "KOR", region: "KR", method: "Microsoft IME", glyph: "한" }), { text: "한" });
  assert.deepEqual(imeRowMark({ lang: "ENG", region: "US", method: "US", glyph: null }), { top: "ENG", bottom: "US" });
});

test("the picker stays open only with the pointer on it or on the input button", () => {
  // A stand-in for an element: what `closest` finds for each selector.
  const at = (found: string[]) => ({ closest: (sel: string) => (found.includes(sel) ? {} : null) });
  assert.equal(imeMenuKeeps(at(["[data-ime-menu]"])), true);
  assert.equal(imeMenuKeeps(at(["button:has([data-ime-button])"])), true);
  assert.equal(imeMenuKeeps(at([])), false);
  assert.equal(imeMenuKeeps(null), false);
});
