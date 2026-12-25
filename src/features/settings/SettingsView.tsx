import { memo, startTransition, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { LinePeek } from "../../notch/preview";
import { AnimatePresence, LayoutGroup, motion, Reorder, useReducedMotion, type MotionStyle, type Variants } from "motion/react";
import {
  AppWindow,
  ArrowsInLineHorizontal,
  BellSimple,
  CheckCircle,
  CircleNotch,
  Columns,
  DotsSixVertical,
  Files,
  Folder,
  GearSix,
  Keyboard,
  Leaf,
  LockSimple,
  MagnifyingGlass,
  Monitor,
  PaintBrush,
  Palette,
  Play,
  Plugs,
  PuzzlePiece,
  Gauge,
  Bug,
  SlidersHorizontal,
  Sparkle,
  Star,
  SquaresFour,
  SignOut,
  Stop,
  Timer,
  X,
  type Icon,
} from "../../ui/iconset";
import { design } from "../../design/design";
import { content, fade, springs } from "../../design/motion";
import { alarmSounds, playAlarm, type AlarmDuration } from "../../lib/sound";
import { createStore } from "../../lib/store";
import { nav, navigate, settingsQuery } from "../../notch/nav";
import { findTab, setupTab } from "../../notch/tabs";
import { PluginSettings } from "../plugins/PluginSettings";
import { plugins } from "../plugins/store";
import {
  autostart,
  build,
  display,
  openSponsors,
  openBugReport,
  openStoreReview,
  portable,
  secrets,
  systemDiagnostics,
  unlockFps,
  type MonitorInfo,
  type SecretName,
} from "../../platform/services";
import { BackupSettings } from "./BackupSettings";
// The suffix tells it from contours.ts on a disk that ignores case.
import { Contours } from "./Contours.tsx";
import { brandOf, styledPoints } from "../system/hero";
import { MorphPath } from "../system/Morph";
import { diagnosticsText } from "./diagnostics";
import { cascades, scopeOptions, shellLayout, showsHeaderTitle } from "./shell";
import { cascadeDelay } from "../../ui/cascade";
import { foldEntry, searchSettings, type Folded, type SearchEntry } from "./search";
import { SearchedContext, SearchIndexContext } from "./searchIndex";
import { github } from "../github/store";
import { leetcode } from "../leetcode/store";
import { settings, updateAsk, updateSettings, type AskProvider } from "../../settings/store";
import { Button, Group, RoomyContext, Row, Segmented, Select, Slider, StyleCards, SubSwitch, Switch, TextField } from "../../ui/controls";
import type { RowSymbol } from "../../ui/materialNames";
import { BAR_ONLY, PET_IDS, PET_SIZE, closedLyrics, closedLyricsPatch, type ClosedSettings, type PartId, type PetId } from "../../notch/row/parts";
import { partInfo } from "../../notch/row/partInfo";
import { PetArt } from "../../notch/pet/Nest";
import { PET_NAMES } from "../../notch/pet/art";
import { effortLevels, providerInfo } from "../ask/providers";
import { discordState, reconnectDiscord } from "../discord/store";
import { fps, useFpsPolling } from "../system/gaming";
import { PlaceSearch } from "../weather/WeatherView";
import { VaultSettings } from "../vault/VaultSettings";
import { ClockLookSettings, TimerLookSettings } from "../timer/LookSettings";
import { focusSounds, type FocusSound } from "../timer/focusSound";
import { ProductivitySettings } from "../water/WaterSettings";
import { ScreenTimeSettings } from "../screentime/ScreenTimeSettings";
import { BreaksSettings } from "../breaks/BreaksSettings";
import { TerminalSettings } from "../terminal/TerminalSettings";
import { MusicSettings } from "../now-playing/MusicSettings";
import { setMusic } from "../now-playing/music";
import { UsageSettings } from "../usage/UsageSettings";
import { SystemSettings } from "../system/SystemSettings";
import { LauncherSettings } from "../launcher/LauncherSettings";
import { FilesSettings } from "../files/FilesSettings";
import { GithubSettings } from "../github/GithubSettings";
import { RevenueSettings } from "../revenue/RevenueSettings";
import { CloudflareSettings } from "../cloudflare/CloudflareSettings";
import { LeetcodeSettings } from "../leetcode/LeetcodeSettings";
import { CalendarSettings } from "../calendar/CalendarSettings";
import { NoticesSettings } from "../notices/NoticesSettings";
import { WindowSettings, keyText } from "../window/WindowSettings";
import { keycaps } from "../window/hotkeys";
import { hotkeyStatus } from "../window/store";
import { TradingSettings } from "../trading/TradingSettings";
import { detectPlace } from "../weather/store";
import { checkForUpdate, installUpdate, update } from "../../lib/update";
import { across } from "../../notch/edge";
import { EdgeSettings } from "../../notch/EdgeSettings";
import { SizeSettings } from "../../notch/SizeSettings";
import { FULLSCREEN_HOLD_MAX, FULLSCREEN_HOLD_MIN, FULLSCREEN_HOLD_STEP } from "../../notch/focusRules";
import { PortableNote } from "../portable/PortableNote";
import { between, changelog, markSeen, useUnseen } from "../../lib/changelog";
import { privacy, togglePresentation, usePresenting } from "../privacy/store";
import { english, language, LANGUAGE_NAMES, LANGUAGES, locale, t, tBackend, type LanguageSetting } from "../../i18n";
import { ChangelogList } from "../whatsnew/ChangelogList";
import { isMac, noWinApis, isLinux } from "../../platform/native";
import { BRIGHTNESS_STEPS, normalizeBrightnessStep } from "../overview/brightness";
import { ThemeSettings } from "../themes/ThemeSettings";
import { HideFromSharingRow } from "../meeting/HideFromSharingRow";
import { hueVar, useIconColors, type Hue } from "../themes/hues";
import { HUE_PILL } from "../themes/themes";
import { ClipboardSettings } from "../clipboard/ClipboardSettings";
import { TranslateSettings } from "../translate/TranslateSettings";
import { NotesSettings } from "../notes/NotesSettings";
import { ResourcesSettings } from "./ResourcesSettings";
import { TaskbarApps, TaskbarGeneral, TaskbarItems, TaskbarLook, useTaskbarShown } from "../taskbar/TaskbarSettings";
import { WidgetsPage } from "../taskbar/WidgetsPage";
import { PomeloMain, PomeloSchemaPage } from "../pomelo/PomeloSettings";
import { loadSchema, pomeloOffered, schema } from "../pomelo/store";
import { engine, loadEngine } from "../files/store";

type PageId =
  | "general"
  | "display"
  | "window"
  | "tools"
  | "timer"
  | "ai"
  | "accounts"
  | "themes"
  | "notices"
  | "plugins"
  | "resources"
  | "taskbar"
  | "taskbar-items"
  | "taskbar-widgets"
  | "taskbar-apps"
  | "taskbar-look"
  | "pomelo"
  // The pages of Pomelo's settings schema, by their id.
  | `pomelo-${string}`;

/** A page of the navigation; `raw`: its label is already in the interface language (the Pomelo schema's titles). */
type NavPage = { id: PageId; label: string; icon: Icon; hue: Hue; raw?: boolean };
const pageName = (p: NavPage) => (p.raw ? p.label : t(p.label));

const allPages: NavPage[] = [
  { id: "general", label: "Allgemein", icon: SlidersHorizontal, hue: "slate" },
  { id: "display", label: "Darstellung", icon: Monitor, hue: "blue" },
  { id: "window", label: "Fenster", icon: AppWindow, hue: "indigo" },
  { id: "tools", label: "Tools", icon: SquaresFour, hue: "orange" },
  { id: "timer", label: "Timer", icon: Timer, hue: "amber" },
  { id: "ai", label: "AI", icon: Sparkle, hue: "violet" },
  { id: "accounts", label: "Verbindungen", icon: Plugs, hue: "teal" },
  { id: "themes", label: "Themen", icon: Palette, hue: "pink" },
  { id: "notices", label: "Mitteilungen", icon: BellSimple, hue: "red" },
  { id: "plugins", label: "Plugins", icon: PuzzlePiece, hue: "green" },
  { id: "resources", label: "Ressourcen", icon: Gauge, hue: "teal" },
  { id: "taskbar", label: "Allgemein", icon: SlidersHorizontal, hue: "slate" },
  { id: "taskbar-items", label: "Elemente", icon: Columns, hue: "blue" },
  { id: "taskbar-widgets", label: "Widgets", icon: SquaresFour, hue: "teal" },
  { id: "taskbar-apps", label: "Apps und Fenster", icon: AppWindow, hue: "indigo" },
  { id: "taskbar-look", label: "Aussehen", icon: PaintBrush, hue: "pink" },
];

/** The settings window's switch shows one scope's pages: the notch's, with those of the whole app, the taskbar's, or Pomelo's. */
type Scope = "notch" | "taskbar" | "pomelo";
const scopeOf = (page: PageId): Scope => (page.startsWith("taskbar") ? "taskbar" : page.startsWith("pomelo") ? "pomelo" : "notch");

const POMELO_MAIN: NavPage = { id: "pomelo", label: "Pomelo", icon: Leaf, hue: "lime" };
/** The schema's page icons, generic names, as Crest's icon and a hue of its own, as Crest's pages have; any other is a gear. */
const POMELO_ICONS: Record<string, [Icon, Hue]> = {
  settings: [GearSix, "slate"],
  general: [GearSix, "slate"],
  palette: [Palette, "pink"],
  appearance: [PaintBrush, "pink"],
  wheel: [CircleNotch, "orange"],
  sliders: [SlidersHorizontal, "blue"],
  files: [Files, "teal"],
  folders: [Folder, "teal"],
  recipes: [Sparkle, "violet"],
  keyboard: [Keyboard, "indigo"],
  notifications: [BellSimple, "red"],
};

/** Pomelo's pages where the scope is offered: its first page, then the schema's once loaded. */
function usePomeloPages(): NavPage[] {
  const loaded = schema.use();
  if (!pomeloOffered) return [];
  const own = (loaded?.pages ?? []).map((p): NavPage => {
    const [icon, hue] = POMELO_ICONS[p.icon ?? ""] ?? POMELO_ICONS[p.id] ?? [GearSix, "slate"];
    return { id: `pomelo-${p.id}`, label: p.title, icon, hue, raw: true };
  });
  return [POMELO_MAIN, ...own];
}

/** The switch between the scopes, in the window's title row (or the demo's panel). */
export function ScopeSwitch({ scopes }: { scopes: Scope[] }) {
  const { scope } = savedPage.use();
  const label: Record<Scope, string> = { notch: t("Notch"), taskbar: t("Taskleiste"), pomelo: t("Pomelo") };
  return (
    <Segmented
      id="settings-scope"
      label={t("Einstellungen")}
      value={scope}
      onChange={(next) => savedPage.set((s) => ({ ...s, scope: next }))}
      options={scopes.map((value) => ({ value, label: label[value] }))}
    />
  );
}

/** The scopes this window offers. */
export function useScopes(): Scope[] {
  return scopeOptions(useTaskbarShown(), pomeloOffered, savedPage.use().scope === "pomelo");
}

/** Deep links from other tools (`navigate("settings", "<section>")`) → page holding that section. Every page's own id opens it too, at its top. */
const sectionPage: Record<string, PageId> = {
  general: "general",
  weather: "general",
  updates: "general",
  display: "display",
  presentation: "display",
  window: "window",
  timer: "timer",
  alarm: "timer",
  ai: "ai",
  ask: "ai",
  usage: "ai",
  accounts: "accounts",
  tools: "tools",
  discord: "accounts",
  trading: "accounts",
  vault: "tools",
  todos: "tools",
  water: "tools",
  terminal: "tools",
  themes: "themes",
  design: "themes",
  system: "tools",
  launcher: "tools",
  translate: "tools",
  files: "tools",
  github: "accounts",
  stripe: "accounts",
  cloudflare: "accounts",
  leetcode: "accounts",
  calendar: "accounts",
  notices: "notices",
  plugins: "plugins",
  resources: "resources",
  taskbar: "taskbar",
  "taskbar-items": "taskbar-items",
  "taskbar-widgets": "taskbar-widgets",
  "taskbar-apps": "taskbar-apps",
  "taskbar-look": "taskbar-look",
  pomelo: "pomelo",
  // A crest://license link (src-tauri/src/pomelo_engine/link.rs), before the schema's `pomelo-<id>` pages below.
  "pomelo-license": "pomelo",
};

/** The page of a section: one of the list, or a page of Pomelo's schema (`pomelo-<id>`, which Pomelo asks for itself). */
const pageOfSection = (section: string): PageId | undefined => sectionPage[section] ?? (/^pomelo-[a-z0-9-]+$/.test(section) ? (section as PageId) : undefined);

/**
 * The open scope and the last page of each, which the settings window's switch reads and sets. They survive closing/opening the
 * notch (the component is rebuilt).
 */
export const savedPage = createStore<{ scope: Scope } & Record<Scope, PageId>>({ scope: "notch", notch: "general", taskbar: "taskbar", pomelo: "pomelo" });
/** For a settings window that closes: its next page was opened by no link (`linkedPage`). */
export const forgetLinkedPage = () => void (linkedPage = null);

/** Opens a page, which becomes the last one of its scope. */
function openPage(page: PageId) {
  const scope = scopeOf(page);
  savedPage.set((s) => ({ ...s, scope, [scope]: page }));
}

// A section asked for opens its page as it comes, so a view built after it shows that page from its first frame (the settings
// window gets its first section while it loads). The view scrolls to the section.
const followSection = () => {
  const page = pageOfSection(nav.get().section ?? "");
  if (!page) return;
  linkedPage = page;
  openPage(page);
};
nav.subscribe(followSection);

/** The page a deep link opened last, until a click opens one: a page opened at its section does not cascade (6.11). */
let linkedPage: PageId | null = null;
// In the browser's panel this view loads only as it opens (tabs.ts): the section that opened it was asked for before.
followSection();

type Hit = SearchEntry & Folded & { page: PageId; groupId: string };

const textOf = (el: Node | null | undefined) => el?.textContent?.trim() ?? "";
/** The Row whose label and group a hit names, inside `root`. */
const findRow = (root: Element, h: Hit) =>
  [...root.querySelectorAll<HTMLElement>("[data-row]")].find((r) => textOf(r.querySelector("[data-row-label]")) === h.label && (r.closest("section")?.id ?? "") === h.groupId);

/** Every Row of the pages rendered under `root` (one `data-page` wrapper each), with its group's title and the English texts. */
function readRows(root: HTMLElement): Hit[] {
  const seen = new Set<string>();
  return [...root.querySelectorAll<HTMLElement>("[data-page]")].flatMap((pageEl) =>
    [...pageEl.querySelectorAll("[data-row]")].flatMap((row) => {
      const page = pageEl.dataset.page as PageId;
      const section = row.closest("section");
      const groupId = section?.id ?? "";
      const label = textOf(row.querySelector("[data-row-label]"));
      const key = `${page}|${groupId}|${label}`;
      if (!label || seen.has(key)) return [];
      seen.add(key);
      // A hint can be several texts (a description and a warning under it): each is an entry of its own, read and put into English apart.
      const hints = [...(row.querySelector("[data-row-hint]")?.childNodes ?? [])].map(textOf).filter(Boolean);
      const group = textOf(section?.querySelector(":scope > h3"));
      return [foldEntry({ page, groupId, label, hint: hints.join(" "), group, en: { label: english(label), hint: hints.map(english).filter(Boolean).join(" "), group: english(group) } })];
    }),
  );
}

/** The settings window's own actions, which Material draws in the page's header instead of the window's title row. */
type Chrome = { onClose: () => void; onDrag: (e: React.MouseEvent) => void; center?: ReactNode };

/** A page's groups wait for the cascade's labels, and start one after another. */
const PAGE_CASCADE = { shown: { transition: { delayChildren: cascadeDelay } } } satisfies Variants;

/**
 * Settings like macOS: categories on the left, only their content on the right.
 * Other tools jump straight to their section via `navigate("settings", "<section>")`.
 */
export function SettingsView({ chrome }: { chrome?: Chrome }) {
  const deepLink = nav.use();
  const saved = savedPage.use();
  const taskbarShown = useTaskbarShown();
  const material = design.use() === "material";
  const reduced = useReducedMotion() === true;
  const pomeloPages = usePomeloPages();
  // Plugin pages are served over http://crestplugin.localhost, which only works on Windows, and live notices have no Mac
  // version (the tool is in WINDOWS_ONLY, src/notch/tabs.ts). The Taskbar's pages show only where the bar can run.
  const pages = [...allPages.filter((p) => (scopeOf(p.id) === "taskbar" ? taskbarShown : !(noWinApis && (p.id === "plugins" || p.id === "resources")) && !(isMac && p.id === "notices"))), ...pomeloPages];
  // A page the list does not show (the Taskbar's, once they hide; a schema page not loaded yet) falls back to its scope's first, then General.
  const page = pages.some((p) => p.id === saved[saved.scope]) ? saved[saved.scope] : (pages.find((p) => scopeOf(p.id) === saved.scope)?.id ?? "general");
  const info = pages.find((p) => p.id === page) ?? allPages[0];
  const iconColors = useIconColors();
  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // What the width decides rather than the width, so a resize between two breakpoints renders nothing.
  const [shell, setShell] = useState(() => shellLayout(820));
  const [titleRoom, setTitleRoom] = useState(() => showsHeaderTitle(820, true));
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [fieldFocused, setFieldFocused] = useState(false);
  // Null until the index has been read.
  const [rows, setRows] = useState<Hit[] | null>(null);
  const [target, setTarget] = useState<Hit | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const typed = query.trim() !== "";
  // The letter paints first and the results follow in the background. The page stays until they are there (the first ones wait for
  // the index); an emptied field brings it back at once.
  const sought = useDeferredValue(query);
  const searched = sought.trim() !== "";
  const searching = typed && searched && rows !== null;
  // Pomelo's schema is asked for only once its scope is opened or a search would look into it: nothing runs for the others.
  const lang = language.use();
  const wheelPackage = engine.use()?.wheel;
  // The search never starts the engine: it finds Pomelo's rows only once the scope was opened in this window (the schema is in memory).
  const wantsSchema = pomeloOffered && scopeOf(page) === "pomelo";
  const schemaRead = !!schema.use()?.pages.length;
  const indexIds = pages
    .filter((p) => scopeOf(p.id) !== "pomelo" || schemaRead)
    .map((p) => p.id)
    .join("\n");
  // The index is there as soon as a search is on its way (the field focused, text in it), so no key waits for it.
  const indexOn = useDeferredValue(fieldFocused || typed);
  // The rows go with it. Not when it only mounts anew, as with a new style: the results on screen stay until it is read again.
  useEffect(() => {
    if (!indexOn) setRows(null);
  }, [indexOn]);
  // Display's rows depend on the monitors: read before it opens, it has them on its first frame.
  useEffect(() => void readMonitors(), []);
  useEffect(() => {
    if (!wantsSchema) return;
    if (wheelPackage === undefined) void loadEngine();
    else loadSchema(lang);
  }, [wantsSchema, wheelPackage, lang]);
  // Text the bar's search sent: into the field, once.
  const asked = settingsQuery.use();
  useEffect(() => {
    if (asked === null) return;
    setQuery(asked);
    setSearchOpen(true);
    settingsQuery.set(null);
  }, [asked]);
  const layout = material ? shell : "list";
  // This setting alone, not the whole store: the view needs no other.
  const contours = useSyncExternalStore(settings.subscribe, () => settings.get().themes.contours);
  const backdrop = !!chrome && contours;
  const [contoursFailed, setContoursFailed] = useState(false);
  // Switched off by choice keeps today's light in the list; WebGL missing or lost gives the light in every layout.
  const light = backdrop ? (contoursFailed ? layout : null) : layout === "list" ? "list" : null;
  // In the rail and the row on top the search is a button, which opens the field.
  const compact = layout !== "list";
  const fieldShown = !compact || searchOpen || typed;
  // A focused field that is taken away sends no blur: React holds the events back while it changes the page.
  useEffect(() => setFieldFocused(document.activeElement === field.current), [material, layout, fieldShown]);

  // Decided once when the page shown changes, so a later render cannot take the labels away from groups still rising. Back from
  // the search to the same page is not a change of page.
  const viewKey = searching ? "search" : page;
  let [view, setView] = useState({ key: viewKey, page, cascade: false });
  if (view.key !== viewKey) {
    const changed = !searching && page !== view.page;
    const aimed = target?.page === page || linkedPage === page;
    view = { key: viewKey, page: searching ? view.page : page, cascade: changed && cascades({ material, reduced, searching, target: aimed }) };
    setView(view);
  }

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = (width: number) => {
      setShell(shellLayout(width));
      setTitleRoom(showsHeaderTitle(width, true));
    };
    measure(el.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => measure(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, [material]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "f") return;
      e.preventDefault();
      // A field not shown yet takes the focus as it mounts (autoFocus).
      setSearchOpen(true);
      field.current?.focus();
      field.current?.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const show = (p: PageId) => {
    setQuery("");
    setSearchOpen(false);
    linkedPage = null;
    openPage(p);
  };

  const openHit = (h: Hit) => {
    show(h.page);
    setTarget(h);
  };

  useEffect(() => {
    if (!target) return;
    // Like the deep link below: the row only exists after the page switch.
    const id = window.setTimeout(() => {
      // Spent once it has scrolled: a target left set would keep every later change of page out of the cascade.
      setTarget(null);
      const box = scroller.current;
      const row = box && findRow(box, target);
      if (!row) return;
      const group = row.closest("section");
      const fits = !!group && row.getBoundingClientRect().bottom - group.getBoundingClientRect().top <= box.clientHeight;
      (fits ? group : row).scrollIntoView({ behavior: "smooth", block: fits ? "start" : "center" });
      row.animate([{ backgroundColor: "var(--color-fill-3)" }, { backgroundColor: "var(--color-fill-3)", offset: 0.4 }, { backgroundColor: "transparent" }], { duration: 1600, easing: "ease-out" });
    }, 120);
    return () => window.clearTimeout(id);
  }, [target]);

  // On the nav object, not the section: the same section asked for again scrolls again (the settings window stays open).
  useEffect(() => {
    const { section } = deepLink;
    if (!section || !sectionPage[section]) return;
    // The section only exists after the page switch (openPage, from the nav subscription above).
    const id = window.setTimeout(
      () => scroller.current?.querySelector<HTMLElement>(`#settings-${section}`)?.scrollIntoView({ behavior: "smooth", block: "start" }),
      120,
    );
    return () => window.clearTimeout(id);
  }, [deepLink]);

  const input = (
    <input
      ref={field}
      value={query}
      onChange={(e) => setQuery(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !query) return;
        // Esc clears first; only an empty field lets it through to close the notch.
        e.stopPropagation();
        setQuery("");
      }}
      onFocus={() => setFieldFocused(true)}
      onBlur={(e) => {
        setFieldFocused(false);
        if (!e.currentTarget.value) setSearchOpen(false);
      }}
      autoFocus={compact}
      placeholder={t("Suchen")}
      aria-label={t("Suchen")}
      spellCheck={false}
      className={`min-w-0 flex-1 bg-transparent text-label outline-none ${material ? "text-body placeholder:text-label-3" : "text-footnote placeholder:text-label-4"}`}
    />
  );
  const searchPill = (place: string) => (
    <label className={`flex h-10 shrink-0 items-center gap-2.5 rounded-full bg-fill-2 px-3.5 text-label-2 focus-within:ring-2 focus-within:ring-primary ${place}`}>
      <MagnifyingGlass size={20} className="shrink-0" />
      {input}
    </label>
  );

  const scopePages = pages.filter((p) => scopeOf(p.id) === scopeOf(page));
  // Material's items: pills with their name in the list, round icons in the rail and the row on top.
  const item = compact ? "size-10 shrink-0 justify-center" : "h-12 shrink gap-3 px-3 text-start text-body font-medium";
  const materialNav = (
    <>
      {/* Out of the row on top, where it would sit beside the active item and take width from a row that scrolls. */}
      {chrome && layout !== "top" && <NavMark id={viewKey} size={compact ? 40 : 54} />}
      {compact ? (
        <button aria-label={t("Suchen")} title={t("Suchen")} onClick={() => setSearchOpen(true)} className="pressable flex size-10 shrink-0 items-center justify-center rounded-full text-label-2">
          <MagnifyingGlass size={20} />
        </button>
      ) : (
        searchPill("mb-2 w-full")
      )}
      {scopePages.map((p) => {
        const active = p.id === page && !searching;
        const name = pageName(p);
        return (
          <button
            key={p.id}
            onClick={() => show(p.id)}
            aria-current={active ? "page" : undefined}
            aria-label={compact ? name : undefined}
            title={compact ? name : undefined}
            className={`pressable relative flex items-center rounded-full ${item} ${active ? "text-on-secondary-container" : "text-label-2"}`}
          >
            {active && (
              <motion.span
                layoutId="settings-page"
                // Under the items it crosses on its way; the nav's isolate keeps it above the nav's own background.
                className="-z-10 absolute inset-0 rounded-full bg-secondary-container"
                style={iconColors ? { background: hueVar(p.hue), opacity: HUE_PILL } : undefined}
                transition={springs.snappy}
              />
            )}
            <p.icon size={20} weight={active ? "fill" : "bold"} className="relative shrink-0" style={iconColors ? { color: hueVar(p.hue) } : undefined} />
            {!compact && <span className="relative">{name}</span>}
          </button>
        );
      })}
      {/* Still the last item, the way people reach Andrea; its name wraps in the long languages. */}
      <button
        onClick={openBugReport}
        aria-label={compact ? t("Fehler melden") : undefined}
        title={compact ? t("Fehler melden") : t("Öffnet das Formular auf GitHub, mit deiner Crest-Version schon eingetragen")}
        className={`pressable relative flex items-center rounded-full text-label-2 ${item}`}
      >
        <Bug size={20} weight="bold" className="relative shrink-0" style={iconColors ? { color: hueVar("rose") } : undefined} />
        {!compact && <span className="relative">{t("Fehler melden")}</span>}
      </button>
    </>
  );

  const header = chrome && (
    // The window is dragged by the header's and the navigation's empty parts.
    <header className="relative flex h-14 shrink-0 items-center gap-2 ps-4 pe-2" onMouseDown={chrome.onDrag}>
      {compact && fieldShown
        ? searchPill("min-w-0 flex-1")
        : (titleRoom || !chrome.center) && <h2 className="truncate text-display font-medium text-label">{pageName(info)}</h2>}
      {chrome.center && !(compact && fieldShown) && <div className="absolute left-1/2 -translate-x-1/2">{chrome.center}</div>}
      <button
        aria-label={t("Schließen")}
        title={t("Schließen")}
        onClick={chrome.onClose}
        className="pressable ms-auto flex size-10 shrink-0 items-center justify-center rounded-full text-label-2"
      >
        <X size={18} weight="bold" />
      </button>
    </header>
  );

  // The same element until the results change, so a key's own render does not draw the list again.
  const found = useMemo(() => rows && <SearchResults hits={searchSettings(rows, sought)} pages={pages} onOpen={openHit} />, [rows, sought, indexIds, lang]);

  const pageArea = (
    // Ref on the stable container: popLayout doesn't pass refs to the child. A container only under Material: it also contains
    // layout and style, a new stacking context and a containing block for fixed elements, which Crest must not get.
    <div ref={scroller} className="relative min-w-0 flex-1 roomy:ms-2 roomy:me-4 roomy:@container">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.div
          key={viewKey}
          className="absolute inset-0 flex flex-col gap-4 overflow-y-auto pb-6 [scrollbar-width:none] roomy:gap-3"
          // The rows' icon circles take the page's hue from here (Row in controls.tsx).
          data-row-hues={iconColors || undefined}
          style={{ maskImage: "linear-gradient(180deg, #000 calc(100% - 28px), transparent)", "--row-hue": hueVar(info.hue) } as MotionStyle}
          {...(view.cascade
            ? { initial: "hidden", animate: "shown", variants: PAGE_CASCADE }
            : { initial: { opacity: 0 }, animate: { opacity: 1, transition: content.enter } })}
          exit={{ opacity: 0, transition: content.exit }}
        >
          {searching ? found : <PageContent page={page} lang={lang} />}
        </motion.div>
      </AnimatePresence>
    </div>
  );

  const hiddenIndex = indexOn && (
    <SearchedContext value={searched}>
      <SearchIndex ids={indexIds} lang={lang} onRows={setRows} />
    </SearchedContext>
  );

  if (material)
    return (
      <RoomyContext value={true}>
        <div
          ref={root}
          data-roomy
          className={`relative flex h-full ${layout === "top" ? "flex-col" : ""} ${backdrop ? "isolate" : ""}`}
          data-contours={(backdrop && !contoursFailed) || undefined}
        >
          {backdrop && <Contours page={viewKey} onFail={setContoursFailed} />}
          {/* A still light of the theme's colour behind the navigation. */}
          {light === "list" && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-y-0 start-0 w-[176px]"
              style={{ background: "radial-gradient(closest-side, var(--color-primary), transparent)", opacity: 0.1 }}
            />
          )}
          {light === "rail" && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-y-0 start-0 w-14"
              style={{ background: "radial-gradient(closest-side, var(--color-primary), transparent)", opacity: 0.1 }}
            />
          )}
          {light === "top" && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 top-14 h-14"
              style={{ background: "radial-gradient(closest-side, var(--color-primary), transparent)", opacity: 0.1 }}
            />
          )}
          {layout === "top" ? (
            <>
              {header}
              <nav className="isolate flex h-14 shrink-0 items-center gap-0.5 overflow-x-auto px-2 [scrollbar-width:none]">{materialNav}</nav>
            </>
          ) : (
            // Scrolls when the items do not fit, keeping 4 px around a focused one for its ring.
            <nav
              className={`relative isolate flex shrink-0 flex-col overflow-y-auto p-2 scroll-py-1 [scrollbar-width:none] ${layout === "rail" ? "w-14 items-center gap-0.5" : "w-[176px] contours:bg-elevated"}`}
              onMouseDown={chrome?.onDrag}
            >
              {materialNav}
            </nav>
          )}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {layout !== "top" && header}
            {/* The panel has no header: the opened field takes a row of its own above the content. */}
            {!chrome && compact && fieldShown && <div className="flex shrink-0 px-2 pb-2">{searchPill("min-w-0 flex-1")}</div>}
            {pageArea}
          </div>
          {hiddenIndex}
        </div>
      </RoomyContext>
    );

  return (
    // Roomy in both styles: the roomy: variant and the context only change anything under Material.
    <RoomyContext value={true}>
      <div ref={root} data-roomy className="flex h-full gap-3 px-4 pt-1 pb-3">
        {/* Scrolls when the pages are taller than the room (the notch's settings tab, the window at its smallest), keeping 4 px around a focused item for its ring; shrink-0 keeps a wrapped name on its two lines. */}
        <nav className="-mx-1 flex w-[144px] shrink-0 flex-col gap-0.5 overflow-y-auto px-1 pb-1 scroll-py-1 [scrollbar-width:none]">
          <label className="mb-1 flex h-7 shrink-0 items-center gap-1.5 rounded-[8px] bg-fill-1 px-2 text-label-3 focus-within:bg-fill-2">
            <MagnifyingGlass size={12} weight="bold" className="shrink-0" />
            {input}
          </label>
          {scopePages.map((p) => {
            const active = p.id === page && !searching;
            return (
              <button
                key={p.id}
                onClick={() => show(p.id)}
                aria-current={active ? "page" : undefined}
                className={`pressable relative flex min-h-8 shrink-0 items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-start text-body transition-colors duration-150 ${
                  active ? "text-label" : "text-label-3 hover:text-label-2"
                }`}
              >
                {active && <motion.span layoutId="settings-page" className="absolute inset-0 rounded-[8px] bg-fill-2" transition={springs.snappy} />}
                <p.icon size={15} weight={active ? "fill" : "bold"} className="relative shrink-0" style={iconColors ? { color: hueVar(p.hue) } : undefined} />
                {/* Wraps like the bug report below: "Apps und Fenster" is longer than the column in most languages. */}
                <span className="relative leading-tight">{pageName(p)}</span>
              </button>
            );
          })}
          {/* Not a page: opens GitHub's form, with this version filled in. */}
          <button
            onClick={openBugReport}
            title={t("Öffnet das Formular auf GitHub, mit deiner Crest-Version schon eingetragen")}
            className="pressable relative flex min-h-8 shrink-0 items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-start text-body text-label-3 transition-colors duration-150 hover:text-label-2"
          >
            <Bug size={15} weight="bold" className="relative shrink-0" style={iconColors ? { color: hueVar("rose") } : undefined} />
            {/* Longer in some languages than the pages' names: it wraps rather than being cut. */}
            <span className="relative leading-tight">{t("Fehler melden")}</span>
          </button>
        </nav>
        {pageArea}
        {hiddenIndex}
      </div>
    </RoomyContext>
  );
}

function SearchResults({ hits, pages, onOpen }: { hits: Hit[]; pages: NavPage[]; onOpen: (h: Hit) => void }) {
  if (!hits.length) return <div className="px-3 pt-2 text-caption text-label-3">{t("Nichts gefunden")}</div>;
  return (
    <div className="flex flex-col divide-y divide-separator overflow-hidden rounded-[12px] bg-fill-1 material:divide-y-0 material:rounded-[24px] material:p-2">
      {hits.map((h) => {
        const found = pages.find((p) => p.id === h.page);
        const name = found ? pageName(found) : "";
        // The Taskbar's General and the Notch's would read alike.
        const scope = scopeOf(h.page);
        const scopeName = scope === "taskbar" ? t("Taskleiste") : scope === "pomelo" && h.page !== "pomelo" ? t("Pomelo") : "";
        return (
          <button
            key={`${h.page}|${h.groupId}|${h.label}`}
            onClick={() => onOpen(h)}
            className="flex min-h-9 flex-col items-stretch px-3 py-1.5 text-start outline-none hover:bg-fill-2 focus-visible:bg-fill-2 material:min-h-12 material:rounded-[16px]"
          >
            <span className="flex items-baseline justify-between gap-3">
              <span className="truncate text-body text-label">{h.label}</span>
              <span className="shrink-0 text-caption text-label-4 material:text-label-2">{[...new Set([scopeName, name, h.group])].filter(Boolean).join(" · ")}</span>
            </span>
            {h.hint && <span className="text-caption text-label-3">{h.hint}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** The settings window's mark: a shape for each page that morphs into the next, under one glyph no page has, as Stellaria's brand. */
function NavMark({ id, size }: { id: string; size: 40 | 54 }) {
  const style = settings.use().themes.materialShape;
  const points = useMemo(() => styledPoints(style, ...brandOf(id)), [style, id]);
  return (
    // 54 is the list's size, where the mark stands above the search pill; the rail and the row on top place it themselves.
    <span aria-hidden className={`relative flex shrink-0 items-center justify-center ${size === 54 ? "mb-2 self-start" : ""}`} style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" className="absolute inset-0 size-full">
        <MorphPath points={points} className="fill-primary forced-colors:fill-[CanvasText]" />
      </svg>
      <Star size={size === 54 ? 24 : 20} weight="fill" className="relative text-on-primary forced-colors:text-[Canvas]" />
    </span>
  );
}

/**
 * Every page, never shown: only read for the search's rows. A memo of the page ids and the language, so a keystroke does not render
 * it. The rows are read once all the pages are there and again when their text changes (rows that wait for data, a hint that changes),
 * and handed on only when they differ. The LayoutGroup keeps its layoutIds apart from the visible ones.
 */
const SearchIndex = memo(function SearchIndex({ ids, lang, onRows }: { ids: string; lang: string; onRows: (rows: Hit[]) => void }) {
  const hidden = useRef<HTMLDivElement>(null);
  const pageIds = ids.split("\n") as PageId[];
  // One page after another in the background: no frame waits for all of them, and a key pressed meanwhile costs only the page under way.
  const [built, setBuilt] = useState(1);
  const ready = built >= pageIds.length;
  useEffect(() => {
    if (!ready) startTransition(() => setBuilt(built + 1));
  }, [ready, built]);
  useLayoutEffect(() => {
    if (!ready) return;
    const root = hidden.current!;
    let last: string | null = null;
    const read = () => {
      const rows = readRows(root);
      const key = rows.map((r) => `${r.page}|${r.groupId}|${r.group}|${r.label}|${r.hint}`).join("\n");
      if (key === last) return;
      last = key;
      startTransition(() => onRows(rows));
    };
    read();
    let frame = 0;
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(read);
    });
    // characterData too: React changes a text in place (a hint, a figure).
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [ready, ids, lang, onRows]);
  return (
    <div ref={hidden} hidden inert>
      <SearchIndexContext value={true}>
        <LayoutGroup id="settings-search">
          {pageIds.slice(0, built).map((id) => (
            <div key={id} data-page={id}>
              <PageContent page={id} lang={lang} />
            </div>
          ))}
        </LayoutGroup>
      </SearchIndexContext>
    </div>
  );
});

/** One settings page's groups; also rendered hidden for the search index. A memo: `lang`, from the roots, brings a new language in. */
const PageContent = memo(function PageContent({ page }: { page: PageId; lang: string }) {
  return (
    <>
      {page === "general" && (
        <>
          <General />
          <Weather />
          <Updates />
          <BackupSettings />
          <Support />
        </>
      )}
      {page === "display" && (
        <>
          <Display />
          <MusicSettings />
          <Presentation />
        </>
      )}
      {page === "window" && <WindowSettings />}
      {page === "tools" && (
        <>
          <Tools />
          {!isMac && <SystemSettings />}
          {findTab("vault") && <VaultSettings />}
          <ProductivitySettings />
          <ScreenTimeSettings />
          {findTab("terminal") && <TerminalSettings />}
          {findTab("launcher") && <LauncherSettings />}
          {findTab("files") && <FilesSettings />}
          <ClipboardSettings />
          <TranslateSettings />
          {findTab("notes") && <NotesSettings />}
        </>
      )}
      {page === "timer" && (
        <>
          <Alarm />
          <FocusSoundSettings />
          <TimerLookSettings />
          <ClockLookSettings />
          <BreaksSettings />
        </>
      )}
      {page === "notices" && <NoticesSettings />}
      {page === "plugins" && <PluginSettings />}
      {page === "resources" && <ResourcesSettings />}
      {page === "ai" && (
        <>
          <Ask />
          <UsageSettings />
          <KeysNote />
        </>
      )}
      {page === "accounts" && (
        <>
          {findTab("discord") && <Discord />}
          <TradingSettings />
          <GithubSettings />
          {/* Their widgets are the Windows bar's alone. */}
          {!noWinApis && <RevenueSettings />}
          {!noWinApis && <CloudflareSettings />}
          <LeetcodeSettings />
          <CalendarSettings />
          <KeysNote />
        </>
      )}
      {page === "themes" && <ThemeSettings />}
      {page === "taskbar" && <TaskbarGeneral />}
      {page === "taskbar-items" && <TaskbarItems />}
      {page === "taskbar-widgets" && <WidgetsPage />}
      {page === "taskbar-apps" && <TaskbarApps />}
      {page === "taskbar-look" && <TaskbarLook />}
      {page === "pomelo" && <PomeloMain />}
      {page.startsWith("pomelo-") && <PomeloSchemaPage id={page.slice("pomelo-".length)} />}
    </>
  );
});

/** Version, update check and install on click. Nothing downloads unasked. */
function Updates() {
  const auto = settings.use().updates.auto;
  const u = update.use();
  const unseen = useUnseen();
  // Remember what was new when the section opened, so the labels stay while reading.
  const [fresh] = useState(() => new Set(unseen.map((e) => e.version)));
  const [showLog, setShowLog] = useState(false);
  const busy = u.phase === "checking" || u.phase === "downloading";
  const status = {
    idle: undefined,
    checking: t("Suche …"),
    current: t("Du hast die neueste Version"),
    available: u.installFailed ? t("Download fehlgeschlagen, später noch einmal versuchen") : t("Neue Version gefunden"),
    downloading: t("Wird geladen … {n} %", { n: Math.round(u.progress * 100) }),
    error: t("Prüfung fehlgeschlagen, später erneut versuchen"),
  }[u.phase];
  const upcoming = u.notes && u.version && u.current ? between(u.notes, u.current, u.version) : [];

  return (
    <Group title={t("Updates")} id="settings-updates">
      <Row icon="info" label={t("Version {v}", { v: u.current ?? "–" })} hint={status}>
        {!u.external && (
          <Button disabled={busy} onClick={() => void checkForUpdate()}>
            {t("Jetzt suchen")}
          </Button>
        )}
      </Row>
      {u.external && <Row icon={u.store ? "storefront" : "update"} label={u.store ? t("Updates kommen über den Microsoft Store") : t("Updates kommen von dort, wo du Crest installiert hast")} />}
      <DiagnosticsRow />
      <PortableNote />
      <AnimatePresence initial={false}>
        {(u.phase === "available" || u.phase === "downloading") && u.version && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={fade} className="overflow-hidden">
            <Row icon="download" label={t("Version {v} verfügbar", { v: u.version })} hint={t("Lädt, installiert und startet neu")}>
              {u.phase === "downloading" ? (
                <div className="h-1.5 w-28 overflow-hidden rounded-full bg-fill-2">
                  <div className="h-full origin-left rtl:origin-right rounded-full bg-primary transition-transform duration-150 ease-linear" style={{ transform: `scaleX(${u.progress})` }} />
                </div>
              ) : (
                <Button primary onClick={() => void installUpdate()}>
                  {t("Jetzt aktualisieren")}
                </Button>
              )}
            </Row>
            {upcoming.length > 0 && <ChangelogList entries={upcoming} />}
          </motion.div>
        )}
      </AnimatePresence>
      <Row icon="campaign"
        label={
          <span className="flex items-center gap-1.5">
            {t("Neuerungen")}
            {unseen.length > 0 && !showLog && <span className="size-[7px] rounded-full bg-link" />}
          </span>
        }
        hint={unseen.length > 0 ? t(unseen.length === 1 ? "Neu in Version {v}" : "{n} Versionen seit deinem letzten Update", { v: unseen[0].version, n: unseen.length }) : undefined}
      >
        <Button
          onClick={() => {
            if (!showLog) markSeen();
            setShowLog((v) => !v);
          }}
        >
          {showLog ? t("Ausblenden") : t("Anzeigen")}
        </Button>
      </Row>
      <AnimatePresence initial={false}>
        {showLog && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={fade} className="overflow-hidden">
            <ChangelogList entries={between(changelog, null, u.current ?? changelog[0].version)} fresh={fresh} />
          </motion.div>
        )}
      </AnimatePresence>
      {!u.external && (
        <Row icon="update" label={t("Automatisch suchen")} hint={t("Alle 4 Stunden, anonym bei GitHub, ohne deine Daten")}>
          <Switch label={t("Automatisch suchen")} checked={auto} onChange={(on) => updateSettings((cur) => ({ updates: { ...cur.updates, auto: on } }))} />
        </Row>
      )}
      <CountRow />
    </Group>
  );
}

/** The anonymous daily count (src/lib/dailyCount.ts), here and in the first-run setup; the hint says all that goes out. */
export function CountRow() {
  const on = settings.use().updates.count;
  return (
    <Row
      icon="monitoring"
      label={t("Diese Installation mitzählen")}
      hint={t("Einmal am Tag an crestisland.app: nur Version, Windows oder macOS und woher Crest stammt. Keine Kennung; das Land ergibt sich aus der IP, die nicht gespeichert wird.")}
    >
      <Switch label={t("Diese Installation mitzählen")} checked={on} onChange={(count) => updateSettings((cur) => ({ updates: { ...cur.updates, count } }))} />
    </Row>
  );
}

/** Copies a plain-text block for bug reports (diagnostics.ts): versions, Windows, monitors, settings and error codes only. */
function DiagnosticsRow() {
  const [copied, setCopied] = useState<"ok" | "failed" | null>(null);
  const copy = async () => {
    const s = settings.get();
    const u = update.get();
    try {
      const [sys, info, port] = await Promise.all([systemDiagnostics(), build.info(), portable.info()]);
      const text = diagnosticsText({
        version: u.current ?? "unknown",
        build: info.store ? "store" : port.portable ? "portable" : "installer",
        os: sys.os,
        osBuild: sys.build,
        arch: sys.arch,
        machine: sys.machine,
        scales: sys.scales,
        textScale: sys.textScale ?? 1,
        panelScale: s.behavior.scale,
        tools: s.tools.filter((x) => x.enabled).map((x) => x.id),
        closedStyle: s.display.idleStyle,
        edge: s.dock.edge,
        anchor: s.dock.anchor,
        errors: [
          ["update", u.phase === "error" ? "check-failed" : null],
          ["github", github.get().error],
          ["leetcode", leetcode.get().error],
          ["fps", fps.get().error],
          ["discord", discordState.get().error],
        ],
      });
      await navigator.clipboard.writeText(text);
      setCopied("ok");
    } catch {
      setCopied("failed");
    }
    window.setTimeout(() => setCopied(null), 1600);
  };
  const hint =
    copied === "ok"
      ? t("Kopiert")
      : copied === "failed"
        ? t("Kopieren fehlgeschlagen")
        : t("Version, Windows, Bildschirme und Einstellungen für einen Fehlerbericht, ohne persönliche Daten");
  return (
    <Row icon="troubleshoot" label={t("Diagnose kopieren")} hint={hint}>
      <Button onClick={() => void copy()}>{t("Kopieren")}</Button>
    </Row>
  );
}

function Support() {
  const { store } = update.use();
  return (
    <Group title={t("Unterstützen")} id="settings-support">
      <Row icon="favorite" label={t("Crest unterstützen")} hint={t("Kostenlos und ohne Werbung. Spenden über GitHub Sponsors sind freiwillig")}>
        <Button onClick={openSponsors}>{t("Sponsern")}</Button>
      </Row>
      {store && (
        <Row icon="star" label={t("Crest bewerten")} hint={t("Eine Bewertung im Microsoft Store hilft anderen, Crest zu finden")}>
          <Button onClick={openStoreReview}>{t("Bewerten")}</Button>
        </Row>
      )}
    </Group>
  );
}

/** Versions with their short notes; `fresh` marks the ones new since your last update. */
function KeysNote() {
  return (
    <div className="flex items-start gap-1.5 px-3 pb-1 text-caption text-label-4">
      <LockSimple size={11} weight="bold" className="mt-0.5 shrink-0" />
      {isMac ? t("Schlüssel liegen im Schlüsselbund von macOS. Alles bleibt auf diesem Mac.") : isLinux ? t("Schlüssel liegen im Schlüsselbund des Desktops (GNOME-Schlüsselbund, KWallet oder KeePassXC). Alles bleibt auf diesem Computer.") : t("Schlüssel liegen in der Windows-Anmeldeinformationsverwaltung. Alles bleibt auf diesem PC.")}
    </div>
  );
}

function Ask() {
  const s = settings.use();
  return (
    <Group title={t("AI-Chat")} id="settings-ask">
      <Row icon="cloud" label={t("Anbieter")}>
        <Segmented<AskProvider>
          id="ask-provider"
          label={t("Anbieter")}
          size="sm"
          value={s.ask.provider}
          onChange={(provider) => updateSettings({ ask: { ...s.ask, provider } })}
          options={(Object.keys(providerInfo) as AskProvider[]).map((p) => ({ value: p, label: t(providerInfo[p].label) }))}
        />
      </Row>
      {s.ask.provider === "custom" && (
        <Row icon="link" label={t("Base-URL")} hint={t("OpenAI-kompatibel, endet meist auf /v1")}>
          <TextField
            value={s.ask.configs.custom.baseUrl}
            onChange={(baseUrl) => updateAsk("custom", { baseUrl: baseUrl.trim() })}
            placeholder="https://…/v1"
            width="w-52"
          />
        </Row>
      )}
      <SecretRow
        name={`ai.${s.ask.provider}` as SecretName}
        icon="key"
        label={t("API-Schlüssel")}
        hint={s.ask.provider === "custom" ? t("Für einen Server auf diesem Computer wie LM Studio oder Ollama nicht nötig") : undefined}
      />
      <Row icon="smart_toy" label={t("Modell")} hint={s.ask.provider === "openrouter" ? t("Modell-ID von openrouter.ai/models") : undefined}>
        <TextField
          value={s.ask.configs[s.ask.provider].model}
          onChange={(model) => updateAsk(s.ask.provider, { model: model.trim() })}
          placeholder={t(providerInfo[s.ask.provider].modelHint)}
          width="w-52"
        />
      </Row>
      <Row icon="psychology" label={t("Denkaufwand")} hint={t("Wie gründlich das Modell nachdenkt")}>
        <Segmented
          id="ask-effort-settings"
          label={t("Denkaufwand")}
          size="sm"
          value={s.ask.configs[s.ask.provider].effort}
          onChange={(effort) => updateAsk(s.ask.provider, { effort })}
          options={effortLevels.map((e) => ({ ...e, label: t(e.label) }))}
        />
      </Row>
    </Group>
  );
}

/** Open on hover or click, the tool it opens on, and the hover delay (also in the first-run setup). */
export function OpenRows() {
  const s = settings.use();
  // The tools in the tool bar, in its order, as the Tools page names them.
  const tools = s.tools.flatMap((x) => {
    const tab = x.enabled ? findTab(x.id) : undefined;
    return tab ? [{ value: x.id, label: t(tab.label) }] : [];
  });
  return (
    <>
      <Row icon="touch_app" label={t("Öffnen")}>
        <Segmented
          id="open-mode"
          label={t("Öffnen")}
          size="sm"
          value={s.openMode}
          onChange={(openMode) => updateSettings({ openMode })}
          options={[
            { value: "hover", label: t("Hover") },
            { value: "click", label: t("Klick") },
          ]}
        />
      </Row>
      <Row icon="open_in_full" label={t("Öffnet auf")}>
        <Select
          value={s.behavior.openOn === "live" || s.behavior.openOn === "last" || tools.some((x) => x.value === s.behavior.openOn) ? s.behavior.openOn : "live"}
          width="w-48"
          options={[{ value: "live", label: t("Laufende Aktivität") }, { value: "last", label: t("Zuletzt geöffnetes Tool") }, ...tools]}
          onChange={(openOn) => updateSettings((cur) => ({ behavior: { ...cur.behavior, openOn } }))}
        />
      </Row>
      {/* A click on a part counts too, so the switch shows with Open: Click as well (#171). */}
      <Row icon="arrow_selector_tool" label={t("Ein Teil öffnet sein Tool")} hint={t("Ein Klick auf einen Teil der geschlossenen Notch öffnet sein Tool, mit Öffnen: Hover auch das Darüberfahren. Aus öffnet sie immer wie bei Öffnet auf gewählt")}>
        <Switch
          label={t("Ein Teil öffnet sein Tool")}
          checked={s.behavior.hoverParts}
          onChange={(hoverParts) => updateSettings((cur) => ({ behavior: { ...cur.behavior, hoverParts } }))}
        />
      </Row>
      <AnimatePresence initial={false}>
        {s.openMode === "hover" && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={fade} className="overflow-hidden">
            <Row icon="hourglass_top" label={t("Hover-Verzögerung")}>
              <Segmented
                id="hover-delay"
                label={t("Hover-Verzögerung")}
                size="sm"
                value={s.hoverDelay}
                onChange={(hoverDelay) => updateSettings({ hoverDelay })}
                options={[
                  { value: "fast", label: t("Schnell") },
                  { value: "normal", label: t("Normal") },
                  { value: "patient", label: t("Geduldig") },
                ]}
              />
            </Row>
            {/* Only Windows tells when an app is full screen (display.rs). */}
            {!noWinApis && (
              <>
                <Row icon="sports_esports" label={t("Im Vollbild öffnen")} hint={t("Solange eine App im Vollbild vorne ist, etwa ein Spiel: normal, erst nach Halten oder nur per Klick öffnen")}>
                  <Segmented
                    id="fullscreen-open"
                    label={t("Im Vollbild öffnen")}
                    size="sm"
                    value={s.fullscreenOpen}
                    onChange={(fullscreenOpen) => updateSettings({ fullscreenOpen })}
                    options={[
                      { value: "normal", label: t("Normal") },
                      { value: "hold", label: t("Halten") },
                      { value: "click", label: t("Klick") },
                    ]}
                  />
                </Row>
                {s.fullscreenOpen === "hold" && (() => {
                  const holdText = t("{n} s", { n: (s.fullscreenHoldMs / 1000).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) });
                  return (
                    <Row icon="hourglass_top" label={t("Haltedauer im Vollbild")} hint={t("Wie lange der Mauszeiger auf der Notch bleiben muss, bevor sie sich im Vollbild öffnet")}>
                      <div className="flex w-44 items-center gap-2">
                        <Slider label={t("Haltedauer im Vollbild")} value={s.fullscreenHoldMs} min={FULLSCREEN_HOLD_MIN} max={FULLSCREEN_HOLD_MAX} step={FULLSCREEN_HOLD_STEP} valueText={holdText} onChange={(fullscreenHoldMs) => updateSettings({ fullscreenHoldMs })} />
                        <span className="tabular w-10 text-end text-caption text-label-2">{holdText}</span>
                      </div>
                    </Row>
                  );
                })()}
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

/** The open shortcut as keycaps, with a warning when another program holds it. */
export function ShortcutRow({ icon }: { icon?: RowSymbol }) {
  const keys = settings.use().behavior.hotkeys.open;
  const openKey = hotkeyStatus.use().open;
  return (
    <Row
      icon={icon}
      label={t("Tastenkürzel")}
      hint={
        !keys ? (
          t("Nicht gesetzt; festlegen unter Fenster")
        ) : openKey === "in-use" ? (
          <span className="text-orange">{t("Ein anderes Programm nutzt diese Kombination, sie ist nicht aktiv; ändern unter Fenster")}</span>
        ) : (
          t("Öffnet und schließt die Notch von überall; ändern unter Fenster")
        )
      }
    >
      {/* Key combinations read left to right in any language. */}
      <span dir="ltr" className="flex items-center gap-1 text-caption text-label-2">
        <Keyboard size={13} weight="bold" className="text-label-3" />
        {keys ? (
          keycaps(keys).map(keyText).map((k) => (
            <kbd key={k} className="rounded-[5px] bg-fill-2 px-1.5 py-0.5 font-sans text-caption material:rounded-[8px] material:bg-fill-3 material:border-b-2 material:border-separator material:font-semibold">{k}</kbd>
          ))
        ) : (
          t("Nicht gesetzt")
        )}
      </span>
    </Row>
  );
}

function General() {
  const s = settings.use();
  const [auto, setAuto] = useState<boolean | null>(null);
  const autostartLabel = noWinApis ? t("Bei der Anmeldung öffnen") : t("Mit Windows starten");
  const [autoError, setAutoError] = useState<string | null>(null);
  useEffect(() => {
    void autostart.get().then(setAuto);
  }, []);

  return (
    <Group>
      <Row icon="language" label={t("Sprache")}>
        <Select<LanguageSetting>
          width="w-40"
          value={s.lang}
          onChange={(lang) => updateSettings({ lang })}
          options={[{ value: "system", label: t("Systemsprache") }, ...LANGUAGES.map((l) => ({ value: l, label: LANGUAGE_NAMES[l] }))]}
        />
      </Row>
      <Row icon="schedule" label={t("Uhrzeit")}>
        <Segmented
          id="clock-format"
          label={t("Uhrzeit")}
          size="sm"
          value={s.units.clock}
          onChange={(clock) => updateSettings((p) => ({ units: { ...p.units, clock } }))}
          options={[
            { value: "24", label: t("24 Std.") },
            { value: "12", label: t("12 Std.") },
          ]}
        />
      </Row>
      <Row icon="hourglass_bottom" label={t("Schließen-Verzögerung")} hint={t("Wie lange die Notch offen bleibt, nachdem der Zeiger sie verlassen hat")}>
        <Segmented
          id="close-delay"
          label={t("Schließen-Verzögerung")}
          size="sm"
          value={s.behavior.closeDelay}
          onChange={(closeDelay) => updateSettings((cur) => ({ behavior: { ...cur.behavior, closeDelay } }))}
          options={[
            { value: "fast", label: t("Schnell") },
            { value: "normal", label: t("Normal") },
            { value: "patient", label: t("Geduldig") },
          ]}
        />
      </Row>
      <Row icon="power_settings_new" label={autostartLabel} hint={autoError ?? undefined}>
        {auto !== null && (
          <Switch
            label={autostartLabel}
            checked={auto}
            onChange={(v) => {
              setAuto(v);
              setAutoError(null);
              // Windows can refuse (the Store build's startup task switched off in Task Manager): say so and show the real state.
              autostart.set(v).catch((e) => {
                setAutoError(tBackend(String(e)));
                void autostart.get().then(setAuto);
              });
            }}
          />
        )}
      </Row>
      <ShortcutRow icon="keyboard" />
      <Row icon="tune" label={t("Einrichtung")} hint={t("Voreinstellung, Aussehen und Öffnen noch einmal wählen")}>
        <Button onClick={() => navigate(setupTab.id)}>{t("Erneut starten")}</Button>
      </Row>
    </Group>
  );
}

const statusAlerts: [keyof ClosedSettings["statusAlerts"], string, string, RowSymbol][] = [
  ["power", "Ladegerät und Akku", "Beim Ein- und Ausstecken, Akku bei 20 und 10 % und wenn er am Ladegerät fertig geladen ist", "battery_charging_full"],
  ["saver", "Energiesparen und Energiemodus", "Wenn das Energiesparen an- oder ausgeht oder du den Energiemodus wechselst", "energy_savings_leaf"],
  ["net", "Netzwerk", "Wenn das Internet wegfällt und zurückkommt", "wifi"],
  ["airplane", "Flugzeugmodus", "Wenn der Flugzeugmodus an- oder ausgeht", "flight"],
  ["bt", "Bluetooth-Geräte", "Beim Verbinden oder Trennen, mit Akku, wenn das Gerät ihn meldet", "bluetooth"],
  ["output", "Ausgabegerät", "Wenn Windows den Ton auf andere Lautsprecher oder Kopfhörer legt; ein Wechsel in Crest zählt nicht", "speaker"],
  ["display", "Bildschirme", "Wenn ein Bildschirm angeschlossen oder getrennt wird, mit seiner Bildwiederholrate", "desktop_windows"],
  ["volume", "Lautstärke", "Mit Pegel, wenn sich die Lautstärke oder Stummschaltung ändert", "volume_up"],
  ["brightness", "Helligkeit", "Eingebauter Bildschirm sofort, externe Monitore über DDC/CI alle 2 Sekunden", "brightness_5"],
  ["lock", "Feststell- und Num-Taste", "Wenn die Feststelltaste oder die Num-Taste umgeschaltet wird", "keyboard_capslock"],
  ["insert", "Einfg-Taste", "Wenn sie allein gedrückt wird; Tastenkürzel wie Umschalt+Einfg zählen nicht", "keyboard_alt"],
  ["mic", "Mikrofon", "Wenn das Mikrofon stumm- oder wieder eingeschaltet wird: mit dem Tastenkürzel, einer Taste am Laptop oder in Windows", "mic"],
  ["focus", "Nicht stören", "Wenn Nicht stören oder eine Fokussitzung an- oder ausgeht", "do_not_disturb_on"],
  ["clip", "Kopieren", "Wenn du Text, einen Link, ein Bild oder Dateien kopierst; braucht das Werkzeug Zwischenablage", "content_copy"],
  ["hideOsd", "Windows-Anzeige ausblenden", "Blendet die Lautstärke- und Helligkeitsanzeige von Windows aus, solange Crest läuft; braucht Lautstärke und Helligkeit", "layers_clear"],
  ["everywhere", "Überall anzeigen", "Lautstärke, Helligkeit, die Sperrtasten, das Mikrofon und das Kopieren auch über Vollbild-Apps und wenn Crest ausgeblendet ist; mit Windows-Anzeige ausblenden erscheint die von Windows nie", "all_inclusive"],
];

/** The monitors last read: Display starts from them, so its rows are there from its first frame and nothing below them jumps. */
let knownMonitors: MonitorInfo[] = [];
const readMonitors = async () => {
  const read = await display.monitors();
  // The same list stays the same object, so a page that already shows it does not render again.
  if (JSON.stringify(read) !== JSON.stringify(knownMonitors)) knownMonitors = read;
  return knownMonitors;
};

/** Where and when the notch shows up. */
function Display() {
  const s = settings.use();
  const d = s.display;
  const fpsError = fps.use().error;
  const [unlocks, setUnlocks] = useState(0);
  // The unlock row shows once the counter has answered "no-admin", so ask while gaming mode is on, not only when a game is up, and
  // again for a new mode or after an unlock.
  useFpsPolling(!noWinApis && s.gaming.mode !== "off", true, `${s.gaming.mode} ${unlocks}`);
  const [monitors, setMonitors] = useState(knownMonitors);
  useEffect(() => {
    void readMonitors().then(setMonitors);
  }, []);
  const label = (m: MonitorInfo, i: number) => `${m.primary ? t("Hauptbildschirm") : t("Bildschirm {n}", { n: i + 1 })} · ${Math.floor(m.width)}×${Math.floor(m.height)}`;

  return (
    <Group id="settings-display">
      {/* Also with one monitor while "follow" or "all" is saved (a laptop undocked), or it could not be changed back. */}
      {(monitors.length > 1 || d.monitorMode !== "chosen") && (
        <Row icon="desktop_windows"
          label={t("Monitor")}
          hint={d.monitorMode === "follow" ? t("Geschlossen wandert die Notch auf den Bildschirm mit dem Mauszeiger") : d.monitorMode === "all" ? t("Eine geschlossene Notch auf jedem Bildschirm; sie öffnet sich dort, wo du sie berührst") : undefined}
        >
          <Select
            width="w-56"
            value={d.monitorMode !== "chosen" ? d.monitorMode : (d.monitor ?? monitors.find((m) => m.primary)?.name ?? monitors[0].name)}
            onChange={(value) =>
              updateSettings((cur) => ({
                display:
                  value === "follow" || value === "all"
                    ? { ...cur.display, monitorMode: value }
                    : { ...cur.display, monitorMode: "chosen", monitor: monitors.find((m) => m.name === value)?.primary ? null : value },
              }))
            }
            options={[
              ...(noWinApis ? [] : [{ value: "follow", label: t("Dem Mauszeiger folgen") }, { value: "all", label: t("Alle Monitore") }]),
              ...monitors.map((m, i) => ({ value: m.name, label: label(m, i) })),
            ]}
          />
        </Row>
      )}
      {!noWinApis && d.monitorMode === "all" && monitors.length > 1 && (
        <Row
          icon="desktop_windows"
          label={t("Verhalten pro Monitor")}
          hint={t("Unabhängig wendet Fensterregeln für jeden Bildschirm einzeln an; Gleich blendet die Kopien zusätzlich aus, wenn eine Regel auf dem Monitor der aktiven Notch greift")}
        >
          <Segmented
            id="monitor-behavior"
            label={t("Verhalten pro Monitor")}
            size="sm"
            value={d.monitorBehavior}
            onChange={(monitorBehavior) => updateSettings((cur) => ({ display: { ...cur.display, monitorBehavior } }))}
            options={[
              { value: "independent", label: t("Unabhängig") },
              { value: "same", label: t("Gleich") },
            ]}
          />
        </Row>
      )}
      {/* Linux has no brightness backend (brightness.rs, macos/brightness.rs). With one screen the switch shows only while on, so it can go off. */}
      {!isLinux && (monitors.length > 1 || d.brightnessAll) && (
        <Row icon="brightness_5" label={t("Gleiche Helligkeit auf allen Bildschirmen")} hint={noWinApis ? undefined : t("Der Helligkeitsregler stellt jeden Bildschirm ein: externe Monitore über DDC/CI, den Laptop-Bildschirm über Windows")}>
          <Switch label={t("Gleiche Helligkeit auf allen Bildschirmen")} checked={d.brightnessAll} onChange={(brightnessAll) => updateSettings((cur) => ({ display: { ...cur.display, brightnessAll } }))} />
        </Row>
      )}
      {!isLinux && (
        <Row icon="mouse" label={t("Mausrad am Helligkeitsregler")} hint={t("So weit bewegt eine Raste die Helligkeit")}>
          <Segmented
            label={t("Mausrad am Helligkeitsregler")}
            id="brightness-step"
            size="sm"
            value={String(d.brightnessStep)}
            onChange={(v) => updateSettings((cur) => ({ display: { ...cur.display, brightnessStep: normalizeBrightnessStep(Number(v)) } }))}
            options={BRIGHTNESS_STEPS.map((n) => ({ value: String(n), label: `${n} %` }))}
          />
        </Row>
      )}
      <EdgeSettings />
      {(d.offset !== 0 || d.y !== 5) && (
        <Row icon="open_with" label={t("Position")} hint={t("Notch an der Kopfzeile oder geschlossen ziehen, um sie zu verschieben")}>
          <Button onClick={() => updateSettings((cur) => ({ display: { ...cur.display, offset: 0, y: 5 } }))}>
            <span className="flex items-center gap-1.5">
              <ArrowsInLineHorizontal size={13} weight="bold" /> {t("Zur Mitte")}
            </span>
          </Button>
        </Row>
      )}
      {/* A Windows appbar (src-tauri/src/notch_strip.rs); a Mac and Linux have none. */}
      {!noWinApis && (
        <Row icon="fit_screen" label={t("Platz für die Notch freihalten")} hint={t("Maximierte Fenster enden an der geschlossenen Notch, am oberen oder unteren Rand. Der Streifen geht über die ganze Breite des Bildschirms; Spiele im Vollbild decken ihn weiter ab")}>
          <Switch label={t("Platz für die Notch freihalten")} checked={s.behavior.keepRoom} onChange={(keepRoom) => updateSettings((cur) => ({ behavior: { ...cur.behavior, keepRoom } }))} />
        </Row>
      )}
      <ClosedStyle />
      {/* Closed, on hover and open together (#162). */}
      <OpenRows />
      <SizeSettings />
      <ClosedParts />
      <PetSettingsRows />
      <Row icon="linear_scale" label={t("Fortschritt auf der Linie")} hint={t("Zeigt, wie weit das Lied ist, solange Musik läuft")}>
        <Switch label={t("Fortschritt auf der Linie")} checked={s.closed.lineProgress} onChange={(lineProgress) => updateSettings((cur) => ({ closed: { ...cur.closed, lineProgress } }))} />
      </Row>
      <Row icon="data_usage" label={t("Hinweis bei Kontingent 70 und 90 %")} hint={t("Braucht den Teil AI-Nutzung")}>
        <Switch label={t("Hinweis bei Kontingent 70 und 90 %")} checked={s.closed.quotaAlerts} onChange={(quotaAlerts) => updateSettings((cur) => ({ closed: { ...cur.closed, quotaAlerts } }))} />
      </Row>
      {/* The download watcher is Windows' only. */}
      {!noWinApis && (
        <Row icon="download_done" label={t("Hinweis bei fertigem Download")} hint={t("Mit Im Ordner zeigen und Zur Ablage, nicht in den Ruhezeiten")}>
          <Switch label={t("Hinweis bei fertigem Download")} checked={s.closed.downloadAlerts} onChange={(downloadAlerts) => updateSettings((cur) => ({ closed: { ...cur.closed, downloadAlerts } }))} />
        </Row>
      )}
      {/* The status events (power, network, Bluetooth, volume, brightness, lock keys) have no Mac backend; hiding Windows' own flyout is Windows' only. */}
      {!isMac && (
        <>
          <Row icon="notification_important" label={t("Statusmeldungen")} />
          {statusAlerts.filter(([k]) => !(isLinux && k === "hideOsd")).map(([k, label, hint, icon]) => (
            <Row key={k} icon={icon} label={t(label)} hint={t(hint)}>
              <Switch label={t(label)} checked={s.closed.statusAlerts[k]} onChange={(v) => updateSettings((cur) => ({ closed: { ...cur.closed, statusAlerts: { ...cur.closed.statusAlerts, [k]: v } } }))} />
            </Row>
          ))}
        </>
      )}
      <Row icon="arrow_range" label={t("Federnde Notch")} hint={t("Beim Öffnen und beim Wechsel des Tools schwingen die Notch und die Fenster der Leiste kurz nach")}>
        <Switch label={t("Federnde Notch")} checked={d.bounce} onChange={(bounce) => updateSettings((cur) => ({ display: { ...cur.display, bounce } }))} />
      </Row>
      <Row icon="graphic_eq" label={t("Animationen immer zeigen")} hint={t("Equalizer und laufende Titel bewegen sich, auch wenn das System Animationen ausschaltet")}>
        <Switch label={t("Animationen immer zeigen")} checked={d.keepMotion} onChange={(keepMotion) => updateSettings((cur) => ({ display: { ...cur.display, keepMotion } }))} />
      </Row>
      {/* Click-through needs the pointer polled, which Linux does not (linux/input.rs). */}
      {!isLinux && (
        <>
          <Row icon="filter_center_focus" label={t("Fokus-Modus mit drei Klicks")} hint={t("Drei schnelle Klicks auf die geschlossene Notch machen sie halb durchsichtig oder zur Linie und lassen Klicks durch. Drei weitere Klicks, das Öffnen per Tastenkürzel oder ein Neustart holen sie zurück.")}>
            <Switch label={t("Fokus-Modus mit drei Klicks")} checked={d.focusClicks} onChange={(focusClicks) => updateSettings((cur) => ({ display: { ...cur.display, focusClicks } }))} />
          </Row>
          {d.focusClicks && (
            <Row icon="opacity"
              label={t("Fokus-Darstellung")}
              hint={d.focusStyle === "line" ? t("Nur eine dünne Linie am Rand, ohne Musik und Co.") : t("Halb durchsichtig")}
            >
              <Segmented
                id="focus-style"
                label={t("Fokus-Darstellung")}
                size="sm"
                value={d.focusStyle}
                onChange={(focusStyle) => updateSettings((cur) => ({ display: { ...cur.display, focusStyle } }))}
                options={[
                  { value: "dim", label: t("Durchsichtig") },
                  { value: "line", label: t("Linie") },
                ]}
              />
            </Row>
          )}
        </>
      )}
      {/* Hardware readings and FPS have no Mac backend yet. */}
      {!noWinApis && (
        <>
          <Row icon="sports_esports"
            label={t("Gaming-Modus")}
            hint={t("FPS und Auslastung in der geschlossenen Notch")}
          >
            <Segmented
              id="gaming-mode"
              label={t("Gaming-Modus")}
              size="sm"
              value={s.gaming.mode}
              onChange={(mode) => updateSettings((cur) => ({ gaming: { ...cur.gaming, mode } }))}
              options={[
                { value: "off", label: t("Aus") },
                { value: "fullscreen", label: t("Bei Vollbild") },
                { value: "on", label: t("Immer") },
              ]}
            />
          </Row>
          {s.gaming.mode === "fullscreen" && d.monitorMode !== "all" && (monitors.length > 1 || s.gaming.monitor !== "fullscreen") && (
            <Row
              icon="desktop_windows"
              label={t("FPS-Anzeige auf")}
              hint={t("Wählt bei mehreren Bildschirmen, ob der Gaming-Modus auf dem Vollbild-Monitor, dem anderen oder beiden erscheint")}
            >
              <Segmented
                id="gaming-monitor"
                label={t("FPS-Anzeige auf")}
                size="sm"
                value={s.gaming.monitor}
                onChange={(monitor) => updateSettings((cur) => ({ gaming: { ...cur.gaming, monitor } }))}
                options={[
                  { value: "fullscreen", label: t("Vollbild-Monitor") },
                  { value: "other", label: t("Anderer Monitor") },
                  { value: "both", label: t("Beide") },
                ]}
              />
            </Row>
          )}
          {fpsError === "no-admin" && <FpsUnlockRow onDone={() => setUnlocks((n) => n + 1)} />}
          {fpsError === "relogin" && (
            <Row icon="speed" label={t("FPS freischalten")} hint={t("Fertig: einmal ab- und wieder anmelden, dann laufen die FPS")}>
              <SignOut size={18} weight="bold" className="text-orange" />
            </Row>
          )}
        </>
      )}
      {/* macOS shows its own recording dots, and Crest cannot read the state there. */}
      {!isMac && (
        <Row icon="fiber_manual_record" label={t("Aufnahme-Punkte")} hint={t("Grün: Mikrofon/Kamera aktiv · Rot: Bildschirm wird aufgenommen")}>
          <Switch label={t("Aufnahme-Punkte")} checked={s.privacyDots} onChange={(privacyDots) => updateSettings({ privacyDots })} />
        </Row>
      )}
    </Group>
  );
}

/** Closed look: notch, capsule or line, with previews, and what the line shows on hover (also in the first-run setup). */
export function ClosedStyle() {
  const { idleStyle: style, linePeek } = settings.use().display;
  return (
    <div className="pb-3">
      <Row icon="rounded_corner"
        label={t("Geschlossen")}
        hint={
          style === "line"
            ? t("Nur eine dünne Linie, ein abgelaufener Timer klappt trotzdem auf")
            : style === "capsule"
              ? t("Schwebt frei, zum Verschieben ziehen")
              : t("Die Notch zeigt Musik, Timer und Co.")
        }
      />
      <div className="px-3">
        <StyleCards
          label={t("Geschlossen")}
          value={style}
          onChange={(idleStyle) => updateSettings((cur) => ({ display: { ...cur.display, idleStyle } }))}
          options={[
            { value: "notch", label: t("Notch"), preview: <ShapePreview d="M6 0H54C51 0 50 1.5 50 4V8C50 11 48 13 45 13H15C12 13 10 11 10 8V4C10 1.5 9 0 6 0Z" /> },
            { value: "capsule", label: t("Kapsel"), preview: <ShapePreview d="M16.5 4H43.5A4.5 4.5 0 0 1 43.5 13H16.5A4.5 4.5 0 0 1 16.5 4Z" /> },
            { value: "line", label: t("Linie"), preview: <ShapePreview d="M15 0H45A1 1 0 0 1 45 2H15A1 1 0 0 1 15 0Z" /> },
          ]}
        />
      </div>
      {style === "line" && (
        <Row icon="arrow_selector_tool" label={t("Beim Darüberfahren")} hint={t("Was die Linie zeigt, solange der Zeiger darauf ist; ein Klick öffnet die Notch, mit Öffnen: Hover auch die Hover-Verzögerung")}>
          <Segmented<LinePeek>
            id="line-peek"
            label={t("Beim Darüberfahren")}
            size="sm"
            value={linePeek}
            onChange={(linePeek) => updateSettings((cur) => ({ display: { ...cur.display, linePeek } }))}
            options={[
              { value: "line", label: t("Linie") },
              { value: "notch", label: t("Notch") },
              { value: "capsule", label: t("Kapsel") },
            ]}
          />
        </Row>
      )}
    </div>
  );
}

/** Miniature of a closed shape hanging from the screen's top edge (viewBox 60 × 16). */
function ShapePreview({ d }: { d: string }) {
  return (
    <svg width={90} height={24} viewBox="0 0 60 16" aria-hidden>
      <path d={d} fill="currentColor" />
    </svg>
  );
}

/** The nest beside the closed notch: which pet (or none), its size, independent of the notch's, and the side it sits on. */
function PetSettingsRows() {
  const { closed: { pet }, dock, display } = settings.use();
  const setPet = (patch: Partial<ClosedSettings["pet"]>) => updateSettings((cur) => ({ closed: { ...cur.closed, pet: { ...cur.closed.pet, ...patch } } }));
  // The line has no nest beside it (Notch.tsx), so the row stays, switched off, to say why (issue #80); the chosen pet
  // is kept and comes back with the notch or the capsule.
  const line = display.idleStyle === "line";
  return (
    <>
      <Row icon="pets"
        label={t("Haustier")}
        hint={
          line
            ? t("Braucht Notch oder Kapsel: neben der Linie ist kein Platz für das Nest")
            : noWinApis
              ? t("Neben der Notch: tanzt zur Musik, freut sich über Erledigtes und schläft, wenn nichts los ist")
              : t("Neben der Notch: tanzt zur Musik, rennt mit der CPU, freut sich über Erledigtes und schläft, wenn nichts los ist")
        }
      >
        <div className="flex items-center gap-2">
          {pet.id && !line && <PetArt id={pet.id} mood="idle" pace=".5s" size={30} />}
          <Select
            value={pet.id ?? "none"}
            width="w-48"
            disabled={line}
            options={[{ value: "none", label: t("Aus") }, ...PET_IDS.map((p) => ({ value: p, label: t(PET_NAMES[p]) }))]}
            onChange={(v) => setPet({ id: v === "none" ? null : (v as PetId) })}
          />
        </div>
      </Row>
      {pet.id && !line && (
        <>
          <Row icon="aspect_ratio" label={t("Größe des Haustiers")} hint={t("Unabhängig von der Größe der Notch")}>
            <div className="flex w-52 items-center gap-2">
              <Slider label={t("Größe des Haustiers")} value={pet.size} min={PET_SIZE.min} max={PET_SIZE.max} step={2} onChange={(size) => setPet({ size })} />
              <span className="tabular w-8 text-end text-caption text-label-2">{pet.size}</span>
            </div>
          </Row>
          <Row icon="swap_horiz" label={t("Seite")}>
            <Segmented label={t("Seite")} id="pet-side" size="sm" value={pet.side} options={across(dock.edge) ? [{ value: "left", label: t("Oben") }, { value: "right", label: t("Unten") }] : [{ value: "left", label: t("Linke Seite") }, { value: "right", label: t("Rechte Seite") }]} onChange={(side) => setPet({ side })} />
          </Row>
        </>
      )}
    </>
  );
}

/** Closed-row parts fed by Windows-only code (hardware readings, the Discord tool, the download watcher, the Bluetooth batteries). */
const NO_MAC_PARTS = new Set<PartId>(["readings", "discord", "downloads", "bluetooth"]);
/** On Linux the hardware readings and the Bluetooth batteries have a backend; the Discord tool and the download watcher do not. */
const NO_LINUX_PARTS = new Set<PartId>(["discord", "downloads"]);

/** Parts of the closed row (notch and capsule share them): drag to reorder, switch on/off. Same pattern as `Tools()`. */
function ClosedParts() {
  const { closed: c, music, discord, tools, notices, github, leetcode: lcSettings, dock, screenTime } = settings.use();
  const [dragging, setDragging] = useState<PartId | null>(null);
  const setClosed = (patch: (cur: ClosedSettings) => Partial<ClosedSettings>) => updateSettings((cur) => ({ closed: { ...cur.closed, ...patch(cur.closed) } }));
  // Only these always show; battery, power and temperature can be missing, so they cannot keep the part alone. The network
  // counts too, so the part can show only the download and upload speed (issue #11).
  const mainReadings = ["cpu", "ram", "gpu", "net"] as const;
  const shown = c.order.filter((id) => !BAR_ONLY.includes(id) && !(isMac && NO_MAC_PARTS.has(id)) && !(isLinux && NO_LINUX_PARTS.has(id)));
  const readingsOn = mainReadings.filter((k) => c.readings[k]).length;
  const iconColors = useIconColors();
  // What a part shows nothing without; the part itself says so while it is on.
  const needs: Partial<Record<PartId, string | false>> = {
    calendar: !tools.some((x) => x.id === "calendar" && x.enabled) && t("Braucht das Tool Kalender"),
    script: !(notices.enabled && notices.cli) && t("Braucht Live-Mitteilungen und crest-notify"),
    github: !github.user.trim() && t("Braucht deinen GitHub-Namen"),
    leetcode: !lcSettings.user.trim() && t("Braucht deinen LeetCode-Namen"),
    screentime: !screenTime.on && t("Bildschirmzeit ist aus"),
  };

  return (
    <div>
      <Row icon="widgets" label={t("Inhalt")} hint={t("Gilt für Notch und Kapsel, zum Sortieren ziehen")} />
      {/* Parts a Mac does not show keep their place at the end of the order. */}
      <Reorder.Group
        as="div"
        axis="y"
        values={shown}
        onReorder={(order: PartId[]) => setClosed((cur) => ({ order: [...order, ...cur.order.filter((id) => !order.includes(id))] }))}
        className="divide-y divide-separator"
      >
        {shown.map((id) => {
          const { label, icon: I, hue } = partInfo[id];
          const on = c.parts[id];
          return (
            <Reorder.Item
              key={id}
              value={id}
              as="div"
              transition={springs.snappy}
              onDragStart={() => setDragging(id)}
              onDragEnd={() => setDragging(null)}
              whileDrag={{ scale: 1.02 }}
              className={`group relative flex h-9 cursor-grab items-center gap-2.5 px-3 active:cursor-grabbing ${
                dragging === id ? "z-10 rounded-[10px] bg-elevated shadow-[0_6px_18px_rgb(0_0_0/0.45)] material:shadow-level4 m3-dragged" : ""
              }`}
            >
              <DotsSixVertical size={13} weight="bold" className="-ms-1 text-label-4 transition-colors group-hover:text-label-3" />
              <I size={15} weight="bold" className={on && iconColors ? "" : on ? "text-label-2" : "text-label-4"} style={on && iconColors ? { color: hueVar(hue) } : undefined} />
              <span className={`flex-1 text-body select-none ${on ? "text-label" : "text-label-3"}`}>
                {t(label)}
                {on && needs[id] && <span className="ms-2 text-caption text-label-3">{needs[id]}</span>}
              </span>
              <div onPointerDown={(e) => e.stopPropagation()} className="flex items-center gap-3">
                {on && id === "readings" &&
                  mainReadings.map((k) => (
                    <SubSwitch
                      key={k}
                      label={k.toUpperCase()}
                      checked={c.readings[k]}
                      // One reading stays on, otherwise the part would be empty.
                      onChange={(v) => (v || readingsOn > 1) && setClosed((cur) => ({ readings: { ...cur.readings, [k]: v } }))}
                    />
                  ))}
                {/* Not on a side edge: the narrow column shows the time alone. */}
                {on && id === "clock" && !across(dock.edge) && <SubSwitch label={t("Datum")} checked={c.clockDate} onChange={(clockDate) => setClosed(() => ({ clockDate }))} />}
                {on && id === "clock" && <SubSwitch label={t("Sekunden")} checked={c.clockSeconds} onChange={(clockSeconds) => setClosed(() => ({ clockSeconds }))} />}
                {/* Every lyric in the closed notch, the lyrics-only row included, which shows lyrics with the title off too (#212). */}
                {id === "title" && (on || music.notchLyrics) && <SubSwitch label={t("Songtext")} checked={closedLyrics(music)} onChange={(v) => setMusic(closedLyricsPatch(v))} />}
                {on && id === "title" && <SubSwitch label={t("Endlos scrollen")} checked={music.titleLoop} onChange={(titleLoop) => setMusic({ titleLoop })} />}
                {on && id === "discord" && <SubSwitch label={t("Sprechende")} checked={discord.closedSpeakers} onChange={(closedSpeakers) => updateSettings((cur) => ({ discord: { ...cur.discord, closedSpeakers } }))} />}
                <Switch label={t(label)} checked={on} onChange={(v) => setClosed((cur) => ({ parts: { ...cur.parts, [id]: v } }))} />
              </div>
            </Reorder.Item>
          );
        })}
      </Reorder.Group>
    </div>
  );
}

/** Presentation mode: one switch, plus automatic while the screen is recorded or shared. */
function Presentation() {
  const { manual, auto } = settings.use().presentation;
  const presenting = usePresenting();
  const recording = privacy.use().screen;
  return (
    <Group title={t("Präsentationsmodus")} id="settings-presentation">
      <Row icon="present_to_all"
        label={t("Präsentationsmodus")}
        hint={presenting && !manual ? t("Aktiv, Bildschirmaufnahme erkannt") : t("Blendet Zwischenablage, Kontostände, Tresor, Aufnahmen und Ablage aus")}
      >
        <Switch label={t("Präsentationsmodus")} checked={presenting} onChange={togglePresentation} />
      </Row>
      {!noWinApis && (
        <Row icon="screen_record" label={t("Bei Bildschirmaufnahme")} hint={t("Teams, Discord, OBS … schaltet sich danach wieder ab")}>
          <Switch
            label={t("Bei Bildschirmaufnahme")}
            checked={auto}
            onChange={(on) => updateSettings((cur) => ({ presentation: { ...cur.presentation, auto: on } }))}
          />
        </Row>
      )}
      {auto && recording && !presenting && (
        <Row icon="stop_screen_share" label={t("Für diese Aufnahme aus")} hint={t("Schaltet sich bei der nächsten wieder ein")} />
      )}
      {/* Linux can't keep a window out of what other apps capture. */}
      {!isLinux && <HideFromSharingRow />}
    </Group>
  );
}

const discordStatus: Record<string, string> = {
  off: "Aus, Tool „Discord“ einschalten",
  "no-config": "Client-ID und Secret fehlen",
  "no-client": "Discord läuft nicht",
  connecting: "Verbinde …",
  authorizing: "In Discord bestätigen",
  ready: "Verbunden",
  error: "Fehler",
};

/** Discord call: your own app in the developer portal (the only way Discord grants voice scopes). */
function Discord() {
  const s = settings.use();
  const state = discordState.use();
  const [id, setId] = useState(s.discord.clientId);
  const save = () => updateSettings({ discord: { ...s.discord, clientId: id.trim() } });
  return (
    <Group title="Discord" id="settings-discord">
      <Row icon="cable" label={t("Status")} hint={state.error ? tBackend(state.error) : undefined}>
        <span className={`text-caption ${state.status === "ready" ? "text-green" : "text-label-2"}`}>{t(discordStatus[state.status] ?? state.status)}</span>
      </Row>
      <Row icon="badge" label={t("Client-ID")}>
        <div className="flex items-center gap-1.5">
          <TextField value={id} onChange={setId} onSubmit={save} placeholder="123456789012345678" width="w-40" />
          {id.trim() !== s.discord.clientId && <Button onClick={save}>{t("Sichern")}</Button>}
        </div>
      </Row>
      <SecretRow name="discord.secret" icon="key" label={t("Client-Secret")} onSaved={reconnectDiscord} />
      <div className="px-3 py-2 text-caption text-label-3">
        {t("discord.com/developers → New Application → OAuth2: Client-ID und Client-Secret kopieren und unter Redirects http://localhost eintragen und speichern. Beim ersten Verbinden fragt Discord einmal nach.")}
      </div>
    </Group>
  );
}

const durations: { value: string; label: string }[] = [
  { value: "0", label: "1×" },
  { value: "5", label: "{n} s" },
  { value: "15", label: "{n} s" },
  { value: "30", label: "{n} s" },
  { value: "-1", label: "Bis Stopp" },
];

/** Timer alarm: sound, volume, duration, with preview. */
function Alarm() {
  const a = settings.use().alarm;
  const [previewing, setPreviewing] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  // Only this preview's own stop: the timer's real alarm shares the global one.
  const stopPreview = useRef<(() => void) | null>(null);
  const set = (patch: Partial<typeof a>) => updateSettings((cur) => ({ alarm: { ...cur.alarm, ...patch } }));

  const preview = (next = a) => {
    window.clearTimeout(timer.current);
    stopPreview.current = playAlarm(next.sound, next.volume, 0);
    setPreviewing(true);
    timer.current = window.setTimeout(() => setPreviewing(false), 2500);
  };
  useEffect(() => () => stopPreview.current?.(), []);

  return (
    <Group id="settings-alarm">
      <Row icon="alarm" label={t("Alarm-Ton")}>
        <div className="flex items-center gap-1.5">
          <button
            aria-label={previewing ? t("Stopp") : t("Probehören")}
            title={previewing ? t("Stopp") : t("Probehören")}
            onClick={() => {
              if (!previewing) return preview();
              stopPreview.current?.();
              setPreviewing(false);
            }}
            className="pressable pressable-fill flex size-7 items-center justify-center rounded-full bg-fill-2 text-label"
          >
            {previewing ? <Stop size={11} weight="fill" /> : <Play size={11} weight="fill" />}
          </button>
          <Select
            width="w-36"
            value={a.sound}
            onChange={(sound) => {
              set({ sound });
              preview({ ...a, sound });
            }}
            options={alarmSounds.map((o) => ({ ...o, label: t(o.label) }))}
          />
        </div>
      </Row>
      <Row icon="volume_up" label={t("Lautstärke")}>
        <div className="flex w-52 items-center gap-2">
          <Slider label={t("Lautstärke")} value={Math.round(a.volume * 100)} min={5} max={100} step={5} onChange={(v) => set({ volume: v / 100 })} />
          <span className="tabular w-8 text-end text-caption text-label-2">{Math.round(a.volume * 100)}</span>
        </div>
      </Row>
      <Row icon="timelapse" label={t("Dauer")} hint={t("Wie lange der Alarm klingelt")}>
        <Segmented label={t("Dauer")} id="alarm-duration" size="sm" value={String(a.duration)} onChange={(v) => set({ duration: Number(v) as AlarmDuration })} options={durations.map((o) => ({ ...o, label: t(o.label, { n: o.value }) }))} />
      </Row>
    </Group>
  );
}

/** Timer: background sound while a focus timer runs, and its volume. */
function FocusSoundSettings() {
  const { focusSound, focusVolume, longBreak } = settings.use().timer;
  const set = (patch: Partial<{ focusSound: FocusSound; focusVolume: number; longBreak: boolean }>) => updateSettings((cur) => ({ timer: { ...cur.timer, ...patch } }));
  return (
    <Group id="settings-focus-sound">
      <Row icon="headphones" label={t("Fokus-Klang")} hint={t("Spielt, solange ein Fokus-Timer läuft")}>
        <Select width="w-44" value={focusSound} onChange={(v) => set({ focusSound: v })} options={focusSounds.map((o) => ({ ...o, label: t(o.label) }))} />
      </Row>
      <Row icon="volume_up" label={t("Lautstärke")}>
        <div className="flex w-52 items-center gap-2">
          <Slider label={t("Lautstärke")} value={Math.round(focusVolume * 100)} min={5} max={100} step={5} onChange={(v) => set({ focusVolume: v / 100 })} />
          <span className="tabular w-8 text-end text-caption text-label-2">{Math.round(focusVolume * 100)}</span>
        </div>
      </Row>
      <Row icon="coffee" label={t("Lange Pause")} hint={t("Nach jeder 4. Fokus-Runde folgt die 15-Minuten-Pause")}>
        <Switch label={t("Lange Pause")} checked={longBreak} onChange={(longBreak) => set({ longBreak })} />
      </Row>
    </Group>
  );
}

/** FPS without admin: unlock once instead of running the notch as administrator every time. */
function FpsUnlockRow({ onDone }: { onDone: () => void }) {
  const [state, setState] = useState<"idle" | "busy" | "ok" | "relogin" | "cancelled" | "failed">("idle");
  const hint = {
    idle: t("Einmalige Windows-Abfrage, danach nie wieder Administratorrechte"),
    busy: t("Bitte die Windows-Abfrage bestätigen …"),
    ok: t("Freigeschaltet, die FPS laufen"),
    relogin: t("Fertig: einmal ab- und wieder anmelden, dann laufen die FPS"),
    cancelled: t("Abgebrochen"),
    failed: t("Hat nicht geklappt, Crest einmal als Administrator starten"),
  }[state];
  return (
    <Row icon="speed" label={t("FPS freischalten")} hint={hint}>
      {state === "ok" || state === "relogin" ? (
        <CheckCircle size={18} weight="fill" className="text-green" />
      ) : (
        <Button
          disabled={state === "busy"}
          onClick={() => {
            setState("busy");
            void unlockFps().then((next) => {
              setState(next);
              // The row goes with the next answer: its check mark shows for a moment first.
              window.setTimeout(onDone, 1000);
            });
          }}
        >
          {t("Freischalten")}
        </Button>
      )}
    </Row>
  );
}

/** Weather location: automatic via IP or fixed, right here without opening the weather tool. */
function Weather() {
  const { weather: w, units } = settings.use();
  const [searching, setSearching] = useState(false);
  // The automatic place while it is looked up, and whether it was not found (#99).
  const [lookup, setLookup] = useState<"idle" | "busy" | "failed">("idle");
  // The switch follows the click: Manual while the search is open, Automatic while the place is looked up.
  const mode = searching ? "manual" : lookup === "busy" || !w || w.auto ? "auto" : "manual";
  const hint = lookup === "failed" ? t("Automatisch nicht gefunden, unter Manuell suchen") : w?.auto ? t("Ungefähr, aus deiner IP-Adresse") : undefined;
  return (
    <Group title={t("Wetter")} id="settings-weather">
      <Row icon="my_location" label={t("Standort")} hint={hint}>
        <Segmented<"auto" | "manual">
          id="weather-mode"
          label={t("Standort")}
          size="sm"
          value={mode}
          onChange={(m) => {
            if (m === "auto") {
              setSearching(false);
              setLookup("busy");
              void detectPlace(true).then((found) => setLookup(found ? "idle" : "failed"));
            } else {
              setSearching(true);
              setLookup("idle");
            }
          }}
          options={[
            { value: "auto", label: t("Automatisch") },
            { value: "manual", label: t("Manuell") },
          ]}
        />
      </Row>
      <Row icon="device_thermostat" label={t("Einheit")}>
        <Segmented
          id="temp-unit"
          label={t("Einheit")}
          size="sm"
          value={units.temp}
          onChange={(temp) => updateSettings((p) => ({ units: { ...p.units, temp } }))}
          options={[
            { value: "c", label: "°C" },
            { value: "f", label: "°F" },
          ]}
        />
      </Row>
      <Row icon="location_on" label={t("Ort")}>
        <Button onClick={() => setSearching((v) => !v)}>{w?.name ?? t("Wird erkannt …")}</Button>
      </Row>
      <AnimatePresence initial={false}>
        {searching && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={fade} className="overflow-hidden">
            <div className="p-2">
              <PlaceSearch compact canCancel onDone={() => setSearching(false)} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </Group>
  );
}

/** Show/hide tools and drag to reorder. At least one stays on. */
function Tools() {
  const s = settings.use();
  // Plugin tools are listed once their list has been read.
  plugins.use();
  // Only tools this platform lists count: one hidden on a Mac cannot be the one that stays on.
  const enabledCount = s.tools.filter((x) => x.enabled && findTab(x.id)).length;
  const [dragging, setDragging] = useState<string | null>(null);

  return (
    <Group>
      <Reorder.Group
        as="div"
        axis="y"
        values={s.tools.map((x) => x.id)}
        onReorder={(ids: string[]) => updateSettings((cur) => ({ tools: ids.map((id) => cur.tools.find((x) => x.id === id)!) }))}
        className="divide-y divide-separator"
      >
        {s.tools.map((tool) => {
          const tab = findTab(tool.id);
          if (!tab) return null;
          return (
            <Reorder.Item
              key={tool.id}
              value={tool.id}
              as="div"
              transition={springs.snappy}
              onDragStart={() => setDragging(tool.id)}
              onDragEnd={() => setDragging(null)}
              whileDrag={{ scale: 1.02 }}
              className={`group relative flex h-9 cursor-grab items-center gap-2.5 px-3 active:cursor-grabbing ${
                dragging === tool.id ? "z-10 rounded-[10px] bg-elevated shadow-[0_6px_18px_rgb(0_0_0/0.45)] material:shadow-level4 m3-dragged" : ""
              }`}
            >
              <DotsSixVertical size={13} weight="bold" className="-ms-1 text-label-4 transition-colors group-hover:text-label-3" />
              <tab.icon size={15} weight="bold" className={tool.enabled ? "text-label-2" : "text-label-4"} />
              <span className={`flex-1 text-body select-none ${tool.enabled ? "text-label" : "text-label-3"}`}>{t(tab.label)}</span>
              <div onPointerDown={(e) => e.stopPropagation()}>
                <Switch
                  label={t(tab.label)}
                  checked={tool.enabled}
                  onChange={(enabled) => {
                    if (!enabled && enabledCount <= 1) return;
                    updateSettings((cur) => ({ tools: cur.tools.map((x) => (x.id === tool.id ? { ...x, enabled } : x)) }));
                  }}
                />
              </div>
            </Reorder.Item>
          );
        })}
      </Reorder.Group>
    </Group>
  );
}

/**
 * Field for a key. Stored values are never read back, it only shows
 * "saved ✓". Typing a new one overwrites it, saving empty deletes it.
 */
export function SecretRow({ name, label, hint, icon, onSaved }: { name: SecretName; label: string; hint?: string; icon?: RowSymbol; onSaved?: () => void }) {
  const [stored, setStored] = useState(false);
  const [value, setValue] = useState("");
  const [saved, setSaved] = useState(false);
  const [confirm, setConfirm] = useState(false);

  useEffect(() => {
    setValue("");
    void secrets.has(name).then(setStored);
  }, [name]);

  useEffect(() => {
    if (!confirm) return;
    const id = window.setTimeout(() => setConfirm(false), 3000);
    return () => window.clearTimeout(id);
  }, [confirm]);

  const save = async () => {
    setConfirm(false);
    await secrets.set(name, value);
    setStored(!!value.trim());
    setValue("");
    setSaved(true);
    setTimeout(() => setSaved(false), 1400);
    onSaved?.();
  };

  return (
    <Row icon={icon} label={label} hint={hint}>
      <div className="flex items-center gap-1.5">
        <AnimatePresence>
          {(saved || (stored && !value)) && (
            <motion.span initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={fade}>
              <CheckCircle size={14} weight="fill" className="text-green" />
            </motion.span>
          )}
        </AnimatePresence>
        <TextField secret value={value} onChange={setValue} onSubmit={() => value && void save()} placeholder={stored ? t("Gespeichert") : t("Einfügen")} width="w-40" />
        {(value || stored) && (
          <Button onClick={() => (value || confirm ? void save() : setConfirm(true))} disabled={!value && !stored}>
            {value ? t("Sichern") : confirm ? t("Wirklich löschen?") : t("Löschen")}
          </Button>
        )}
      </div>
    </Row>
  );
}
