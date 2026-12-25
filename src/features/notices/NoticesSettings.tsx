import { useEffect, useState } from "react";
import { settings, updateSettings } from "../../settings/store";
import { Button, Group, Row, Segmented, Select, Switch, TextField } from "../../ui/controls";
import { t } from "../../i18n";
import { update } from "../../lib/update";
import { noticeSounds } from "../../lib/sound";
import { minutes, ruleFor, type NoticeRule, type NoticeSettings, type NoticeSoundSetting } from "./rules";
import { pickSoundFile, playNoticeSound, refreshStatus, requestAccess, requestFailed, setAppRule, setNoticesEnabled, soundFileError, sourceStatus } from "./store";
import { isLinux } from "../../platform/native";

const modeText: Record<string, string> = {
  "event-log": "Aktiv · liest jede neue Mitteilung, sobald Windows sie meldet",
  polling: "Aktiv · prüft jede Sekunde (Ereignisprotokoll nicht verfügbar)",
  failed: "Windows liefert keine Mitteilungen",
  off: "Aus",
};

const ruleOptions: { value: NoticeRule; label: string }[] = [
  { value: "show", label: "Zeigen" },
  { value: "mute", label: "Stumm" },
  { value: "hide", label: "Aus" },
];

const patch = (p: (n: NoticeSettings) => Partial<NoticeSettings>) => updateSettings((cur) => ({ notices: { ...cur.notices, ...p(cur.notices) } }));

/**
 * Live notices on or off, Windows' notifications with the access Windows asks for once, and Windows' banners hidden: in Notices and in
 * the first-run setup.
 */
export function NoticeSwitches() {
  const n = settings.use().notices;
  const status = sourceStatus.use();
  const failed = requestFailed.use();
  const store = update.use().store;
  // Access may have changed in Windows Settings while Crest ran: read again when the page opens and when its window comes back. With a
  // function of its own: the settings search's hidden copy goes while the page stays, and would take a shared one along.
  useEffect(() => {
    const read = () => refreshStatus();
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, []);

  // On Linux the source is the desktop's notifications, and there is nothing of Windows' to say about it.
  const modeLines: Record<string, string> = isLinux
    ? { "event-log": "Aktiv · liest jede neue Mitteilung, sobald der Desktop sie meldet", failed: "Der Desktop liefert keine Mitteilungen", off: "Aus" }
    : modeText;

  const windowsHint =
    failed && status.access !== "allowed" ? t("Windows hat nicht gefragt: Einstellungen › Datenschutz und Sicherheit › Benachrichtigungen, Zugriff für Apps erlauben")
    : status.access === "unspecified" ? t("Windows muss den Zugriff einmal erlauben")
    : status.access === "denied" ? t("In Windows abgelehnt: Einstellungen › Datenschutz und Sicherheit › Benachrichtigungen")
    : status.access === "unavailable" ? t("Auf diesem Windows nicht verfügbar")
    : n.enabled && n.windows ? t(modeLines[status.mode] ?? status.mode)
    : t("Liest Titel und Text der Mitteilungen anderer Apps, entfernt sie nur, wenn du sie in Crest löschst");

  return (
    <>
      <Row icon="notifications" label={t("Live-Mitteilungen")} hint={t("Mitteilungen in der geschlossenen Notch und im Verlauf. Alles bleibt auf diesem PC.")}>
        <Switch label={t("Live-Mitteilungen")} checked={n.enabled} onChange={setNoticesEnabled} />
      </Row>
      {n.enabled && (
        <Row icon="notifications_active" label={t(isLinux ? "Desktop-Mitteilungen" : "Windows-Mitteilungen")} hint={windowsHint}>
          <div className="flex items-center gap-2">
            {status.access === "unspecified" && n.windows && <Button onClick={() => void requestAccess()}>{t("Zugriff erlauben")}</Button>}
            <Switch label={t(isLinux ? "Desktop-Mitteilungen" : "Windows-Mitteilungen")} checked={n.windows} onChange={(windows) => patch(() => ({ windows }))} />
          </div>
        </Row>
      )}
      {/* The Store build cannot change Windows' settings (banners.rs). */}
      {n.enabled && n.windows && !store && !isLinux && (
        <Row icon="notifications_off" label={t("Windows-Banner ausblenden")} hint={t("Mitteilungen erscheinen nur in Crest und bleiben in der Mitteilungszentrale von Windows")}>
          <Switch label={t("Windows-Banner ausblenden")} checked={n.hideBanners} onChange={(hideBanners) => patch(() => ({ hideBanners }))} />
        </Row>
      )}
    </>
  );
}

/** Live notices: master switch, sources, quiet hours and the rule for each app seen. */
export function NoticesSettings() {
  const n = settings.use().notices;
  const status = sourceStatus.use();
  const store = update.use().store;
  const fileError = soundFileError.use();
  const apps = Object.entries(n.apps).sort((a, b) => a[1].localeCompare(b[1]));

  return (
    <>
      <Group title={t("Live-Mitteilungen")} id="settings-notices">
        <NoticeSwitches />
        {n.enabled && (
          <>
            {/* Crest's own sound with the card (issue #31); the Store build cannot mute Windows' (banners.rs). */}
            <Row icon="music_note"
              label={t("Ton")}
              hint={
                isLinux
                  ? t("Spielt, wenn eine Mitteilung in der Notch erscheint.")
                  : store
                  ? t("Spielt, wenn eine Mitteilung in der Notch erscheint. Den Windows-Ton schaltest du in den Windows-Einstellungen unter Benachrichtigungen aus.")
                  : t("Spielt, wenn eine Mitteilung in der Notch erscheint. Für diese Apps bleibt der Windows-Ton aus, solange Crest läuft.")
              }
            >
              <div className="flex items-center gap-2">
                {n.sound !== "off" && <Button onClick={() => playNoticeSound()}>{t("Probehören")}</Button>}
                <Select<NoticeSoundSetting>
                  width="w-36"
                  value={n.sound}
                  // The first time, "own file" opens the picker; cancelled, the sound stays as it was.
                  onChange={(sound) => {
                    soundFileError.set(null);
                    if (sound === "file" && !n.soundFile) void pickSoundFile();
                    else patch(() => ({ sound }));
                  }}
                  options={[
                    { value: "off", label: t("Aus") },
                    ...noticeSounds.map((s) => ({ value: s.value, label: t(s.label) })),
                    // The picker for it is Windows' (notice_sound.rs).
                    ...(isLinux ? [] : [{ value: "file" as const, label: t("Eigene Datei") }]),
                  ]}
                />
              </div>
            </Row>
            {/* Also after a refused first pick, which leaves the sound as it was, so the reason shows. */}
            {(n.sound === "file" || fileError !== null) && (
              <Row icon="audio_file"
                label={t("Tondatei")}
                hint={
                  fileError === "format" ? t("Diese Datei kann Crest nicht abspielen: MP3, WAV, OGG, M4A oder FLAC")
                  : fileError === "size" ? t("Die Datei ist größer als 5 MB")
                  : fileError ? t("Die Datei konnte nicht kopiert werden")
                  : n.soundFile || t("Keine Datei gewählt")
                }
              >
                <Button onClick={() => void pickSoundFile()}>{t("Datei wählen …")}</Button>
              </Row>
            )}
            {/* crest-notify is Windows' only. */}
            {!isLinux && <Row icon="code" label="crest-notify" hint={
                !n.cli ? t("Für Skripte und Agent-Hooks")
                : status.pipe ? t("Bereit · für Skripte und Agent-Hooks")
                : status.pipeFailed ? t("Kanal konnte nicht geöffnet werden · belegt ein anderes Programm den Namen?")
                : t("Startet …")
              }>
              <Switch label="crest-notify" checked={n.cli} onChange={(cli) => patch(() => ({ cli }))} />
            </Row>}
            <Row icon="content_copy" label={t("Kopier-Knopf für Einmalcodes")} hint={t("Erscheint, wenn eine Mitteilung einen Code enthält. Die Kopie bleibt aus dem Verlauf der Zwischenablage und wird nach 30 s geleert.")}>
              <Switch label={t("Kopier-Knopf für Einmalcodes")} checked={n.copyCodes} onChange={(copyCodes) => patch(() => ({ copyCodes }))} />
            </Row>
          </>
        )}
      </Group>

      {n.enabled && (
        <Group title={t("Ruhezeiten")}>
          <Row icon="present_to_all" label={t("Im Präsentationsmodus")} hint={t("Mitteilungen gehen still in den Verlauf")} />
          <Row icon="bedtime" label={t("Jeden Tag")} hint={t("Zur selben Zeit still, auch über Mitternacht")}>
            <div className="flex items-center gap-1.5">
              {n.quiet.on && (
                <>
                  <TimeField value={n.quiet.from} onChange={(from) => patch((c) => ({ quiet: { ...c.quiet, from } }))} />
                  <span className="text-caption text-label-3">{t("bis")}</span>
                  <TimeField value={n.quiet.to} onChange={(to) => patch((c) => ({ quiet: { ...c.quiet, to } }))} />
                </>
              )}
              <Switch label={t("Jeden Tag")} checked={n.quiet.on} onChange={(on) => patch((c) => ({ quiet: { ...c.quiet, on } }))} />
            </div>
          </Row>
        </Group>
      )}

      {n.enabled && (
        <Group title={t("Apps")}>
          {apps.length === 0 && <Row icon="apps" label={t("Noch keine")} hint={t("Apps erscheinen hier mit ihrer ersten Mitteilung")} />}
          {apps.map(([id, name]) => (
            // The Windows app id only as a tooltip: as a second line it cluttered the list and long ids ran under the buttons (issue #4).
            <Row icon="apps" key={id} label={<span title={id}>{name}</span>}>
              <Segmented
                id={`notice-rule-${id}`}
                label={name}
                size="sm"
                value={ruleFor(n.rules, id)}
                options={ruleOptions.map((o) => ({ value: o.value, label: t(o.label) }))}
                onChange={(rule) => setAppRule(id, rule)}
              />
            </Row>
          ))}
          {apps.length > 0 && <div className="px-3 py-2 text-caption text-label-3">{t("Stumm: nur im Verlauf. Aus: verworfen.")}</div>}
        </Group>
      )}
    </>
  );
}

/** "HH:MM"; saved only once it reads as a time, outlined red until then and back to the saved time on leaving. */
function TimeField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  const save = (v: string) => {
    setDraft(v);
    if (minutes(v) !== null) onChange(v.trim().padStart(5, "0"));
  };
  return <TextField value={draft} onChange={save} onBlur={() => setDraft(value)} invalid={minutes(draft) === null} placeholder="22:00" width="w-14" />;
}
