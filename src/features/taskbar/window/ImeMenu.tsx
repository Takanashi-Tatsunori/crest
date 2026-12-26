import { useEffect, useState } from "react";
import { t } from "../../../i18n";
import { taskbar, type ImeLayout } from "../../../platform/services";
import { IME_MENU_LEAVE_MS, imeFont, imeMenuKeeps, imeRowMark } from "../widgets";
import { CircledLetter } from "./SysItems";

/**
 * The input language picker, opened by a click on the language indicator, as Windows 11's own list by the tray: "Keyboard
 * layout" with its Win+Space hint, a row for each input language and method Windows has turned on (the one in front marked by a
 * bar at its start), and Windows' Language & region page. A row asks the app in front for that language (input.rs
 * `taskbar_ime_select`) and closes the picker.
 *
 * The bar stays a window that a click does not make the foreground one while the picker is open (input.rs `taskbar_ime_hover`),
 * as over the input button: the keyboard stays with the app in front, which is the one switched, and the bar never takes the
 * focus, the step that had Windows load the input method into Crest. So the picker cannot hear a click in another app, as
 * Windows' can: it closes once the pointer has left it and the input button for a moment (IME_MENU_LEAVE_MS), and on a choice,
 * a click on the button again, or a click elsewhere on the bar.
 */
export function ImeMenu({ close }: { close: () => void }) {
  const [rows, setRows] = useState<ImeLayout[] | null>(null);
  useEffect(() => {
    let live = true;
    taskbar.imeLayouts().then(
      (l) => live && setRows(l),
      () => live && setRows([]),
    );
    return () => {
      live = false;
    };
  }, []);
  // The bar stays unfocusable while the picker is open; it is given back once the pointer is on neither the picker nor the button.
  useEffect(() => {
    void taskbar.imeHover(true).catch(() => {});
    let timer = 0;
    // Whether the pointer was on the picker: the input button gives the bar back as the pointer leaves it for the picker
    // (InputButton's onLeave), so coming onto the picker takes it again before any click there.
    let onMenu = false;
    const check = (el: Element | null) => {
      window.clearTimeout(timer);
      const now = el?.closest("[data-ime-menu]") != null;
      if (now && !onMenu) void taskbar.imeHover(true).catch(() => {});
      onMenu = now;
      if (!imeMenuKeeps(el)) timer = window.setTimeout(close, IME_MENU_LEAVE_MS);
    };
    const over = (e: PointerEvent) => check(e.target instanceof Element ? e.target : null);
    const left = () => check(null);
    document.addEventListener("pointerover", over);
    document.documentElement.addEventListener("pointerleave", left);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerover", over);
      document.documentElement.removeEventListener("pointerleave", left);
      const onButton = document.querySelector("button:has([data-ime-button])")?.matches(":hover") ?? false;
      if (!onButton) void taskbar.imeHover(false).catch(() => {});
    };
  }, [close]);

  return (
    <div data-ime-menu className="flex w-72 flex-col">
      <div className="flex items-center justify-between gap-2 px-2 pt-1.5 pb-1">
        <span className="text-footnote font-semibold text-label">{t("Tastaturlayout")}</span>
        <span className="flex items-center gap-1 rounded-[4px] bg-fill-2 px-1.5 py-0.5 text-caption text-label-2">
          <WinKey />
          <span>+</span>
          <span>{t("Leertaste")}</span>
        </span>
      </div>
      {rows === null ? (
        <div className="h-12" />
      ) : rows.length === 0 ? (
        <div className="px-2 py-2 text-footnote text-label-3">{t("Keine Eingabesprachen gefunden")}</div>
      ) : (
        rows.map((row) => <LayoutRow key={row.key} row={row} close={close} />)
      )}
      <div className="my-1 h-px bg-separator" />
      <button
        role="menuitem"
        onClick={() => {
          close();
          void taskbar.settings("language").catch(() => {});
        }}
        className="flex h-8 w-full items-center rounded-[6px] px-2 text-start text-footnote text-label outline-none hover:bg-fill-2 focus-visible:bg-fill-2 material:rounded-[12px] pressable-wide"
      >
        {t("Weitere Tastatureinstellungen")}
      </button>
    </div>
  );
}

/** One input language: its mark, its name and its input method or layout under it, the one in front with Windows' bar at its start. */
function LayoutRow({ row, close }: { row: ImeLayout; close: () => void }) {
  const mark = imeRowMark(row);
  const font = imeFont(row.lang, row.region);
  return (
    <button
      role="menuitemradio"
      aria-checked={row.active}
      onClick={() => {
        close();
        if (!row.active) void taskbar.imeSelect(row.key).catch(() => {});
      }}
      className={`relative flex w-full min-w-0 items-center gap-3 rounded-[6px] px-2 py-1.5 text-start outline-none hover:bg-fill-2 focus-visible:bg-fill-2 material:rounded-[12px] pressable-wide ${row.active ? "bg-fill-2" : ""}`}
    >
      {row.active && <span aria-hidden className="absolute inset-y-2.5 start-0 w-[3px] rounded-full bg-accent material:bg-primary" />}
      <span aria-hidden lang={font.tag || undefined} className="flex size-8 shrink-0 items-center justify-center text-label" style={{ fontFamily: font.family, fontWeight: 400, lineHeight: 1 }}>
        {"ring" in mark ? (
          <CircledLetter letter={mark.ring} size={18} />
        ) : "text" in mark ? (
          <span style={{ fontSize: 18 }}>{mark.text}</span>
        ) : (
          <span className="block text-center" style={{ fontSize: 10, lineHeight: "12px" }}>
            <span className="block whitespace-nowrap">{mark.top}</span>
            <span className="block whitespace-nowrap">{mark.bottom}</span>
          </span>
        )}
      </span>
      <span className="flex min-w-0 flex-col">
        <span dir="auto" className="truncate text-footnote text-label">
          {row.name}
        </span>
        {row.method && (
          <span dir="auto" className="truncate text-caption text-label-2">
            {row.method}
          </span>
        )}
      </span>
    </button>
  );
}

/** The Windows key's logo, as the hint in Windows' own list draws it. */
function WinKey() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="size-3" fill="currentColor">
      <rect x="1" y="1" width="6.5" height="6.5" />
      <rect x="8.5" y="1" width="6.5" height="6.5" />
      <rect x="1" y="8.5" width="6.5" height="6.5" />
      <rect x="8.5" y="8.5" width="6.5" height="6.5" />
    </svg>
  );
}
