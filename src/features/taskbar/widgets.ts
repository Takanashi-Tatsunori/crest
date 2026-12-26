// The closed notch's parts as widgets of Crest's bar, and the buttons that open a tool: which items are widgets, what a click on one
// opens, their size, and adding or removing one. Pure, so the rules are tested without the app around them.

import { PART_IDS, partTool, type PartId } from "../../notch/row/parts.ts";
import { ICON, SYS_IDS, TASKBAR_DEFAULTS, TOOL_BUTTONS, WIDGET_VARIANTS, fitIcon, isObj, variantOf, type BarItem, type SysId, type SysItem, type TaskbarSettings, type ToolItem, type WidgetVariants, type Zone } from "./model.ts";
import { opensInBar } from "./panelModel.ts";
import type { BarLook } from "./look.ts";
import type { PrivacyState } from "../../platform/services.ts";

/** What the settings take off the bar and put back like a widget: the widgets, the tray, Stato, the Crest button, the tool buttons and Windows' buttons. */
export type Removable = PartId | "tray" | "status" | "crest" | ToolItem | SysItem;

export const isWidget = (id: string): id is PartId => PART_IDS.includes(id as PartId);
export const isTool = (id: string): id is ToolItem => id.startsWith("tool:");
/** A tool button's tool. */
export const toolOf = (id: ToolItem): string => id.slice("tool:".length);
const SYS_ITEMS: readonly string[] = SYS_IDS.map((id) => `sys:${id}`);
/** One of Windows' buttons the bar knows; another window may send a raw `sys:` id it does not (storeCore.ts:51-57). */
export const isSys = (id: string): id is SysItem => SYS_ITEMS.includes(id);
/** A Windows button's id. */
export const sysOf = (id: SysItem): SysId => id.slice("sys:".length) as SysId;
/**
 * What the trash takes while it is dragged along the bar (ItemDrop): the widgets, the tool buttons, Windows' buttons, Stato and the
 * Crest button (a right click on the bar still opens its menu), as Remove in Settings does. Never the tray, whose icons would all be
 * out of reach, nor Start or the apps.
 */
export const trashable = (id: string): id is Removable => isWidget(id) || isTool(id) || isSys(id) || id === "status" || id === "crest";
/** The Windows buttons that show on the main bar only, as Windows keeps them; every other one is on every bar. */
const PRIMARY_SYS: readonly SysId[] = ["widgets", "input", "privacy", "recycle", "eject", "hotspot"];
/**
 * Whether a Windows button shows on the primary bar only: Windows widgets, the input language, the privacy indicators, the Recycle Bin,
 * ejecting a USB drive and the mobile hotspot, which Windows keeps on the main taskbar.
 */
export const sysPrimaryOnly = (id: SysItem): boolean => PRIMARY_SYS.includes(sysOf(id));
/** Whether the notch polls the privacy state for the bar: on, with its privacy button on it. */
export const privacyOnBar = (t: TaskbarSettings): boolean => t.enabled && Object.values(t.zones).some((items) => items.includes("sys:privacy"));
/** Whether the Next to-do shortcut applies: on, with the Next to-do widget on the bar. */
export const todoOnBar = (t: TaskbarSettings): boolean => t.enabled && Object.values(t.zones).some((items) => items.includes("todo"));
/** What says "input method" at the end of Windows' names for one, and Microsoft's prefix on all of its own: neither tells two apart. */
const METHOD_GENERIC = /(\s+(IME|Input Method|Input)|输入法|輸入法|入力|입력기)\s*$/i;
const METHOD_VENDOR = /^(微软|微軟|Microsoft)\s*/i;

/**
 * The input method's name short enough for the input language's button (#99): a Latin one by its first word's first three letters,
 * upper case ("Microsoft Pinyin" PIN), any other by its first two characters ("微信输入法" 微信).
 * shortcut: two methods of one vendor still look alike (搜狗拼音 and 搜狗五笔 are both 搜狗); the full name is in the button's label.
 */
export function methodShort(name: string): string {
  let s = name.trim();
  s = s.replace(METHOD_GENERIC, "") || s;
  s = s.replace(METHOD_VENDOR, "") || s;
  const latin = /^[A-Za-z0-9]+/.exec(s);
  return latin ? latin[0].slice(0, 3).toUpperCase() : Array.from(s.replace(/\s/g, "")).slice(0, 2).join("");
}

/** Windows' own UI fonts, Latin first: the input language's letters are drawn in these, as Windows draws them by the tray. */
const UI_LATIN = '"Segoe UI Variable Text", "Segoe UI"';
const UI_CJK: Record<string, string> = {
  ja: '"Yu Gothic UI", "Meiryo UI"',
  ko: '"Malgun Gothic"',
  "zh-Hans": '"Microsoft YaHei UI", "Microsoft YaHei"',
  "zh-Hant": '"Microsoft JhengHei UI", "Microsoft JhengHei"',
};

/**
 * The language tag and the fonts for the input language's glyphs (あ, 가, 中, Ⓙ, 한): the language's own Windows UI font, so a
 * kana or a Hangul letter is never drawn in a fallback font that does not match Windows' (or in one with bitmaps for small sizes).
 * `lang` and `region` are the indicator's ("JPN", "JP"; "ZHO", "TW"). An empty tag for a language without such a font.
 */
export function imeFont(lang: string, region: string): { tag: string; family: string } {
  const tag =
    lang === "JPN" ? "ja" : lang === "KOR" ? "ko" : lang === "ZHO" || lang === "CHI" ? (["TW", "HK", "MO"].includes(region) ? "zh-Hant" : "zh-Hans") : "";
  const cjk = UI_CJK[tag];
  return { tag, family: `${UI_LATIN}, ${cjk ? `${cjk}, ` : ""}sans-serif` };
}

/** Clicks on the input mode icon closer together than this are one (Rust drops them too, input.rs `TOGGLE_GAP`). */
export const IME_CLICK_GAP = 350;
/** Whether a click at `now` (ms) switches the input mode, the last one that did having been at `last`. */
export const imeClickCounts = (last: number | null, now: number): boolean => last === null || now - last >= IME_CLICK_GAP || now < last;
/**
 * Whether a click at (`x`, `y`) is on the input mode icon, whose box is `mode` (null without one). By the pointer's place, not
 * the click's target: a bar button holds the pointer from its press (press.ts `startPress`, for a drag), so the click that ends
 * the press lands on the button itself and never on the icon inside it.
 */
export const onModeIcon = (mode: { left: number; right: number; top: number; bottom: number } | null, x: number, y: number): boolean =>
  mode !== null && x >= mode.left && x < mode.right && y >= mode.top && y < mode.bottom;

/**
 * The mark a row of the input language picker draws, as Windows' list by the tray: an input method's glyph (Ⓙ drawn as a ringed
 * J, 한, 拼, ㄅ), else the language over the method's short name or the region ("ENG" over "US").
 */
export function imeRowMark(row: { lang: string; region: string; method: string | null; glyph: string | null }): { ring: string } | { text: string } | { top: string; bottom: string } {
  if (row.glyph === "Ⓙ") return { ring: "J" };
  if (row.glyph) return { text: row.glyph };
  return { top: row.lang, bottom: row.region };
}

/** How long the picker stays open once the pointer has left both it and the input button, ms: it cannot hear a click in another app. */
export const IME_MENU_LEAVE_MS = 700;
/**
 * Whether the picker stays open with the pointer over `el`: over the picker itself ([data-ime-menu]) or the input button that
 * opened it ([data-ime-button]); null (the pointer off the bar's window) does not.
 */
export const imeMenuKeeps = (el: { closest: (selector: string) => unknown } | null): boolean =>
  el !== null && (el.closest("[data-ime-menu]") !== null || el.closest("button:has([data-ime-button])") !== null);

/** What the privacy button shows, in Windows' order. */
export const privacyParts = (p: PrivacyState): ("mic" | "camera" | "location")[] => (["mic", "camera", "location"] as const).filter((k) => p[k]);
/** What Add Windows button offers, in SYS_IDS' order: the buttons not on the bar. */
export const addableSys = (zones: Record<Zone, BarItem[]>): SysItem[] =>
  SYS_IDS.map((id): SysItem => `sys:${id}`).filter((id) => !Object.values(zones).some((items) => items.includes(id)));
/** A tool switched on or off in the notch's settings (settings.tools). */
export type ToolSwitch = { id: string; enabled: boolean };

/**
 * The ink a widget's preview on the Widgets page wears, as the bar's own (useBarSurface in window/BarGlass.tsx): Dark's (`dark`)
 * under Liquid Glass + whatever the surface, the closed notch's (`closed`) on the Notch surface, the theme's (undefined) otherwise.
 */
// shortcut: a copy of useBarSurface's ink line, BarGlass.tsx being Material's; one helper for both once the contract lets it move.
export function previewInk(look: BarLook, surface: TaskbarSettings["surface"], closed: Record<string, string> | undefined, dark: Record<string, string>): Record<string, string> | undefined {
  return look === "plus" ? { ...dark, "--accent": dark["--theme-accent"] } : surface === "notch" ? closed : undefined;
}

/**
 * The tools the bar's own widgets open, as partTool has none for them: Hardware for Top apps, the battery and the temperatures, To-dos,
 * the note, the Converter, Clocks and Wallpapers.
 */
const BAR_ONLY_TOOLS: Partial<Record<PartId, string>> = { processes: "system", battery: "system", temps: "system", todo: "todos", note: "notes", currency: "convert", world: "clocks", wallpaper: "wallpapers" };

/**
 * The tool a widget opens in the panel over the bar; null for the clock, which opens Crest's Notices and Calendar on the main bar and
 * Windows' notification centre on the others, for the widgets whose panel is the bar's own (widgetPanel), Device batteries among them,
 * whose part opens Overview in the notch, for the microphone, whose click mutes it, for the stopwatch, whose click starts and pauses it,
 * for Keep awake, whose click turns it on or off, and for Unread, whose click opens an app.
 */
export const widgetTool = (id: PartId): string | null => (id === "clock" || id === "bluetooth" ? null : (BAR_ONLY_TOOLS[id] ?? partTool(id)));

/**
 * The panel of the bar's own a widget opens in place of a tool: the disk widget its drives, every bar's clock (and beside it the time
 * progress and the date, which show on the main bar only) Crest's Notices over its Calendar, the crypto widget its coin's week, Device
 * batteries the quick panel on its Bluetooth page. Null for the others.
 */
export const widgetPanel = (id: PartId): "disks" | "clock" | "crypto" | "quick" | null =>
  id === "disk" ? "disks" : id === "progress" || id === "date" || id === "clock" ? "clock" : id === "crypto" ? "crypto" : id === "bluetooth" ? "quick" : null;

/** Widgets with a right-click menu of their own over the Crest menu's rows (window/WidgetMenu.tsx). */
export const hasWidgetMenu = (id: PartId): boolean => ["title", "stopwatch", "todo", "keepawake", "unread", "wallpaper"].includes(id);

/**
 * A widget's size against the notch's: 1 with the default icons, growing and shrinking with the icons the bar draws, times the widgets'
 * own size (`size`, percent). Never under 0.75, where the row's 12 px text is 9 px, unless the icons are smaller already, and never over
 * the largest icons the bar's height draws, so the 30 px cell stays inside the bar.
 */
export const widgetScale = (height: number, iconSize: number, size: number): number => {
  const k = fitIcon(height, iconSize) / TASKBAR_DEFAULTS.iconSize;
  return Math.min(fitIcon(height, ICON[1]) / TASKBAR_DEFAULTS.iconSize, Math.max(Math.min(k, 0.75), (k * size) / 100));
};

/**
 * Whether a widget sits on Stato's pill: weather and hardware, which Andrea named, off Tiles, whose tile is already one. Windows 11's
 * clock has no pill, and a long title in one would change the bar more than asked.
 */
export const pillWidget = (id: PartId, tiles: boolean): boolean => !tiles && (id === "weather" || id === "readings");

/**
 * A widget button's width for a body `width` wide at scale `k`: even, so a centred zone stays on whole pixels, plus the 8 px a bar
 * button keeps on each side, or in the pill (`pad`, statusPill) the pill's own sides, as the pill is the whole button, as Stato's.
 */
export const widgetWidth = (width: number, k: number, pad: number | null): number => Math.round((width * k) / 2) * 2 + (pad === null ? 16 : 2 * pad);

/** The widgets on the bar, reading left, center, right. */
export const barWidgets = (zones: Record<Zone, BarItem[]>): PartId[] => [...zones.left, ...zones.center, ...zones.right].filter(isWidget);

/** The panel's tools that still need their switch in the notch, which records the clipboard's history only while one of them is on (main.tsx). */
const NOTCH_SWITCHED: readonly string[] = ["clipboard", "ask"];

/**
 * Whether a button of `tool` shows on the bar and in Add tool: one the notch opens only while the tool is on there, since the notch
 * opens its first tool in place of one switched off (Notch.tsx:105-108), and so the Clipboard and Ask (NOTCH_SWITCHED); one the panel
 * opens, and Find on screen, a page without a switch, always. Never one the bar does not offer: another window gets the settings' raw
 * JSON from a storage event, without normalizeZones (storeCore.ts:51-57).
 */
export const toolShown = (tool: string, tools: readonly ToolSwitch[]): boolean =>
  TOOL_BUTTONS.includes(tool) &&
  ((opensInBar({ kind: "tool", tool }) && !NOTCH_SWITCHED.includes(tool)) || tool === "find" || tools.some((x) => x.id === tool && x.enabled));

/** The zones the bar draws and fits: without the buttons whose tool cannot open (toolShown). */
export function shownZones(zones: Record<Zone, BarItem[]>, tools: readonly ToolSwitch[]): Record<Zone, BarItem[]> {
  const keep = (id: BarItem) => !isTool(id) || toolShown(toolOf(id), tools);
  return { left: zones.left.filter(keep), center: zones.center.filter(keep), right: zones.right.filter(keep) };
}

/** What Add tool offers, in the notch's order: the tools a button can open (TOOL_BUTTONS) not on the bar and able to open (toolShown). */
export const addableTools = (zones: Record<Zone, BarItem[]>, tools: readonly ToolSwitch[]): string[] =>
  TOOL_BUTTONS.filter((id) => !Object.values(zones).some((items) => items.includes(`tool:${id}`)) && toolShown(id, tools));

/**
 * The widgets the notch's stores run for the bar (barParts): all of them while the bar is on and its sources run (feed.tsx: it shows,
 * or it slid away less than SLIDE_KEEP_MS ago), none while it is off, and otherwise only Discord, which stays connected: each connect
 * is a login with a token refresh, and a failed one asks for consent again.
 */
export const barPartsFor = (widgets: PartId[], on: boolean, shown: boolean): PartId[] =>
  !on ? [] : shown ? widgets : widgets.filter((id) => id === "discord");

/** Whether a widget on the bar other than Weather draws the weather now (`weather`): the clock's Time and weather, the date's week. */
export const weatherWanted = (parts: readonly PartId[], variants: unknown): boolean =>
  (parts.includes("clock") && variantOf(variants, "clock") === "weather") || (parts.includes("date") && variantOf(variants, "date") === "week");

/**
 * The sources the notch runs for the bar (feed.tsx): those of `parts`, the equalizer's, which keeps the audio capture on, while a
 * bar's panel shows Now Playing (`media`), whose equalizer only listens to the levels, and the weather's, which keeps the forecast
 * fresh, while another widget draws the weather (`weather`, weatherWanted).
 */
export const barSources = (parts: readonly PartId[], media: boolean, weather = false): readonly PartId[] => {
  const eq = media && !parts.includes("equalizer") ? [...parts, "equalizer" as const] : parts;
  return weather && !eq.includes("weather") ? [...eq, "weather" as const] : eq;
};

/** How long the notch keeps the bar's widget sources after the primary bar starts sliding away (auto-hide), ms: back within it, the bar finds them running. */
export const SLIDE_KEEP_MS = 30_000;

/** What the notch hears of the primary bar (`bar://shown`, bar.rs `notch_hears`): its window shows (a full-screen app and the hide hotkey hide it), and its page slid it off the screen. */
export interface BarSeen {
  shown: boolean;
  slid: boolean;
}

/**
 * The widgets' sources once the primary bar goes from `before` to `now`: running while it shows and is up; kept for SLIDE_KEEP_MS when
 * it starts sliding away from up ("keep"), then resting; resting at once when its window hides, and while it shows again still slid.
 * Null when nothing changed, so a repeated message neither stops them nor starts another wait.
 */
export function sourcesAfter(before: BarSeen, now: BarSeen): "run" | "keep" | "rest" | null {
  if (now.shown === before.shown && now.slid === before.slid) return null;
  if (!now.shown) return "rest";
  if (!now.slid) return "run";
  return before.shown && !before.slid ? "keep" : "rest";
}

/**
 * The zones with `id` (a widget or a tool button) last in `to`, before the Crest button when the zone ends with it, so the button
 * stays at the edge (the button itself, taken off, comes back there); Windows' Search right after Start in the zone that has it.
 * One already on the bar leaves them as they are.
 */
export function addWidget(zones: Record<Zone, BarItem[]>, id: Removable, to: Zone): Record<Zone, BarItem[]> {
  if (Object.values(zones).some((items) => items.includes(id))) return zones;
  const items = zones[to];
  // Search beside Start, as Windows 11 has it; anything else at the end, before the Crest button.
  const start = id === "sys:search" ? items.indexOf("start") : -1;
  const at = start >= 0 ? start + 1 : items.at(-1) === "crest" ? items.length - 1 : items.length;
  return { ...zones, [to]: [...items.slice(0, at), id, ...items.slice(at)] };
}

/** The zones without `id`, a widget or a tool button. */
export const removeWidget = (zones: Record<Zone, BarItem[]>, id: Removable): Record<Zone, BarItem[]> => ({
  left: zones.left.filter((x) => x !== id),
  center: zones.center.filter((x) => x !== id),
  right: zones.right.filter((x) => x !== id),
});

/** One version a widget offers on the Widgets page: its variant (null for a widget with only today's look), and for the digital clock its date. */
export type WidgetChoice = { variant: string | null; date?: boolean };

const hasVersions = (id: PartId): id is keyof WidgetVariants => Object.hasOwn(WIDGET_VARIANTS, id);

/** The clock's versions after its two digital ones, in the Widgets page's order; two zones comes last, offered only with a zone. */
const CLOCK_FACES = ["analog", "flip", "segment", "weather"] as const;

/**
 * The versions the Widgets page offers for `id`, today's first. The clock's "time and date" and "time only" are the digital clock with
 * taskbar.clock.date, its only source (design 3D); two zones only while the Clocks tool has a zone (`zones`).
 */
export function widgetChoices(id: PartId, zones: boolean): WidgetChoice[] {
  if (id === "clock")
    return [{ variant: "digital", date: true }, { variant: "digital", date: false }, ...CLOCK_FACES.map((variant) => ({ variant })), ...(zones ? [{ variant: "zones" }] : [])];
  return hasVersions(id) ? WIDGET_VARIANTS[id].map((variant) => ({ variant })) : [{ variant: null }];
}

/**
 * The index in widgetChoices of the version the bar draws: the saved one (through variantOf), the clock's digital ones by its date, also
 * for Two time zones saved while no zone draws them.
 */
export function chosenChoice(id: PartId, variants: unknown, date: boolean, zones: boolean): number {
  if (id === "clock") {
    const v = variantOf(variants, "clock");
    const i = v === "digital" ? -1 : widgetChoices("clock", zones).findIndex((c) => c.variant === v);
    return i >= 0 ? i : date ? 0 : 1;
  }
  return hasVersions(id) ? (WIDGET_VARIANTS[id] as readonly string[]).indexOf(variantOf(variants, id)) : 0;
}

/** Whether the clock the bar draws has seconds to switch: the digital one alone, also for Two time zones saved while no zone draws them. */
export const clockHasSeconds = (variants: unknown, zones: boolean): boolean => chosenChoice("clock", variants, true, zones) < 2;

/**
 * The settings patch for picking `c` for `id`: the version in variants, the digital clock's date in clock (and no clock in
 * variants), nothing for a widget without versions or when the saved settings already say so, compared with what is saved, not
 * with the version shown (Two time zones saved without a zone shows the digital clock). `cur.variants` may be raw JSON from
 * another window (storeCore.ts:51-57).
 */
export function applyChoice(cur: Pick<TaskbarSettings, "variants" | "clock">, id: PartId, c: WidgetChoice): Partial<TaskbarSettings> {
  const variants = (isObj(cur.variants) ? cur.variants : {}) as TaskbarSettings["variants"];
  if (!hasVersions(id) || c.variant === null) return {};
  const patch: Partial<TaskbarSettings> =
    id === "clock" && c.variant === "digital"
      ? { variants: (({ clock: _, ...rest }) => rest)(variants), clock: { ...cur.clock, date: c.date ?? cur.clock.date } }
      : { variants: { ...variants, [id]: c.variant } };
  const same = Object.entries(patch).every(([k, v]) => JSON.stringify(v) === JSON.stringify(cur[k as keyof typeof cur]));
  return same ? {} : patch;
}

/**
 * The version an arrow key moves to from `at` of `count`: Right and Down the next, Left and Up the previous (Left and Right swapped
 * right to left), wrapping; Home the first, End the last; undefined for any other key.
 */
// shortcut: local until material-style's src/ui/radioKeys.ts arrowStep lands with the merge, then use it.
export function variantKey(key: string, at: number, count: number, rtl: boolean): number | undefined {
  const step = key === "ArrowDown" || key === (rtl ? "ArrowLeft" : "ArrowRight") ? 1 : key === "ArrowUp" || key === (rtl ? "ArrowRight" : "ArrowLeft") ? -1 : 0;
  if (step) return (at + step + count) % count;
  return key === "Home" ? 0 : key === "End" ? count - 1 : undefined;
}
