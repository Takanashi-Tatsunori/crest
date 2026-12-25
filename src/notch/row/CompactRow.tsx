import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useMotionValue, useTransform } from "motion/react";
import { content, fade, springs } from "../../design/motion";
import { useNowPlaying } from "../../platform/media";
import { settings } from "../../settings/store";
import { LiveArtwork } from "../../features/now-playing/LiveActivity";
import { LIVE_LYRIC_MAX, LiveLyric } from "../../features/now-playing/LiveLyric";
import { useClosedLyric } from "../../features/now-playing/lyrics";
import type { ClosedLyricPair } from "../../features/now-playing/lrc";
import { Equalizer, RELEASE_CAPTURE_MS } from "../../features/now-playing/Equalizer";
import { timer } from "../../features/timer/store";
import { useDiscordCall } from "../../features/discord/store";
import { useGamingLive } from "../../features/system/gaming";
import { usage } from "../../features/usage/store";
import { Dots, dotsWidth, usePrivacyDots } from "../../features/privacy/PrivacyDots";
import { naturalWidth, planVisible, type PlacedPart, type RowItem } from "./layout";
import { besideLyric, lyricsButtonAllows, partTool, pausedMusicVisibility, shownWhileMusicOnly, trackCaption } from "./parts";
import { useRowVisible } from "./visibility";
import { CAPTION_FONT, fontEpoch, measureText } from "./measure";
import { Carousel } from "./Carousel";
import { Marquee } from "./Marquee";
import { RING, RING_GAP, Ring, ringProps, ringProviders } from "./parts/Rings";
import { READING_GAP, ReadingView, readingWidth, useReadings } from "./parts/Readings";
import { Clock, clockWidth } from "./parts/Clock";
import { TimerPart, timerWidth } from "./parts/TimerPart";
import { DiscordPart, discordWidth } from "./parts/DiscordPart";
import { GithubPart, githubWidth, useGithubToday } from "./parts/GithubPart";
import { LeetcodePart, leetcodeWidth, useLeetcodeToday } from "./parts/LeetcodePart";
import { WeatherPart, useWeatherNow, weatherWidth } from "./parts/WeatherPart";
import { NextEventPart, nextEventWidth, useNextEvent } from "./parts/NextEventPart";
import { ScriptParts, scriptPartsWidth } from "./parts/ScriptPart";
import { scriptParts } from "../../features/notices/store";
import { Coffee } from "../../ui/iconset";
import { t } from "../../i18n";
import { awake, powerTimer } from "../../features/overview/store";
import { POWER_RING, PowerTimerRing } from "../../features/overview/PowerNotice";
import { DownloadsPart, downloadsCaption, downloadsWidth } from "./parts/DownloadsPart";
import { useBtPart } from "./parts/BtPart";
import { useDayPart, useScreenTimePart } from "./parts/ScreenTimePart";
import { isMac } from "../../platform/native";
import { downloads } from "../../features/downloads/store";

/** True while `on`, and for `ms` after it turns off: GSMTC reports a short pause on seek and track change. */
export function useHeld(on: boolean, ms: number): boolean {
  const [held, setHeld] = useState(on);
  useEffect(() => {
    if (on) return setHeld(true);
    const id = window.setTimeout(() => setHeld(false), ms);
    return () => window.clearTimeout(id);
  }, [on, ms]);
  return on || held;
}

/** The line the row last showed, kept across the remount that comes with each close. */
let lastLine: { song: string; line: ClosedLyricPair | null } | null = null;

/** The lyrics take a moment to come back after a remount; for that moment the row keeps the line it had, instead of showing the title and then jumping to the line. */
function useRememberedLyric(np: { title?: string; artist?: string } | null, live: ClosedLyricPair | null): ClosedLyricPair | null {
  const song = np ? `${np.title}\n${np.artist}` : "";
  const [warm, setWarm] = useState(true);
  useEffect(() => {
    const id = window.setTimeout(() => setWarm(false), 800);
    return () => window.clearTimeout(id);
  }, []);
  const held = warm && live === null && lastLine?.song === song ? lastLine.line : null;
  useEffect(() => {
    if (live !== null || !warm) lastLine = { song, line: live };
  }, [song, live, warm]);
  return live ?? held;
}

/**
 * The closed notch's content: the chosen parts side by side, centred, in the order from the settings, with the cover first
 * and the privacy dots last. Widths are fixed or measured, never read back from layout, so changing digits never move a
 * neighbour. Reports its content width; the shape is that plus its insets. Mounted only while the row is on screen
 * (closed or peeking, not the line, not focus, not hidden for fullscreen), so its audio, timers and polling stop with it.
 * Laid out at its designed size and drawn `scale` times as big (Notch.tsx): `room` is the widest it gets at that size.
 */
export function CompactRow({ room, scale, covered, onWidth }: { room: number; scale: number; covered: boolean; onWidth: (content: number) => void }) {
  useRowVisible();
  fontEpoch.use();
  // One subscription per part of the settings the row reads, so a change elsewhere (a slider in Settings) leaves it alone.
  const closed = settings.use((s) => s.closed), music = settings.use((s) => s.music), h12 = settings.use((s) => s.units.clock === "12"), speakers = settings.use((s) => s.discord.closedSpeakers);
  const np = useNowPlaying();
  const playing = useHeld(!!np?.isPlaying, RELEASE_CAPTURE_MS);
  const running = timer.use().endsAt !== null;
  const call = useDiscordCall();
  const rings = ringProviders(usage.use().providers);
  const gaming = useGamingLive();
  const readings = useReadings(closed, gaming);
  const dots = usePrivacyDots();
  const awakeOn = !!awake.use();
  const scheduledPower = powerTimer.use();
  const gh = useGithubToday();
  const lc = useLeetcodeToday();
  const weather = useWeatherNow(closed.parts.weather);
  const next = useNextEvent();
  const scripted = scriptParts.use();
  const dl = downloads.use();
  const screen = useScreenTimePart(closed.parts.screentime);
  const day = useDayPart(closed.parts.timeline);
  const bt = useBtPart(closed.parts.bluetooth && !isMac);
  const [hovered, setHovered] = useState(false);
  // The title stays while paused, like the cover, unless hidden under Settings > Display > Music (#210); it only scrolls while playing.
  const shown = pausedMusicVisibility(playing, music.hideWhenPaused);
  // With its switch on, the lyrics button in Music shows and hides them here too (#209).
  const lyricsOn = lyricsButtonAllows(music);
  const lyricsEnabled = lyricsOn && ((closed.parts.title && music.titleLyrics) || music.notchLyrics);
  const lyric = useRememberedLyric(np, useClosedLyric(np, lyricsEnabled, { roman: music.closedRoman === true, translation: music.closedTranslation === true, both: music.closedTranslationOriginal === true }));
  // Lyric mode of the title part: the current line while shown; the title before the first line, in long pauses,
  // while paused (when lyrics are hidden on pause) and without lyrics.
  const titleLyric = lyricsOn && music.titleLyrics && shown.lyrics && lyric ? lyric : null;
  const caption = titleLyric ? titleLyric.main : (np && shown.title) ? trackCaption(np.title ?? "", np.artist ?? "") : "";
  // Lyrics in the closed notch: while a line is sung (or kept visible on pause), cover and line (with a running timer, a Discord call or gaming mode's readings) replace the row,
  // which grows and shrinks with each line.
  const lyricOnly = lyricsOn && music.notchLyrics && lyric && shown.lyrics ? lyric : null;
  // Only cover and lyrics while playing: keeps the rest of the row hidden before the first line, in long pauses and in songs without lyrics (#208).
  const musicOnly = lyricsEnabled && !!np && playing && music.closedMusicOnly === true;

  const parts: { item: RowItem; draw: (p: PlacedPart) => ReactNode }[] = [];
  const fixed = (id: string, width: number, draw: () => ReactNode) => parts.push({ item: { id, kind: "fixed", width }, draw });
  if (np && shown.cover) fixed("cover", 20, () => <LiveArtwork artwork={np.artwork} />);
  // This build shows no eyes in the row (#91): the owner did not want them, so the saved switch is ignored and the settings have none.
  if (lyricOnly) {
    const text = measureText(lyricOnly.main);
    const subText = lyricOnly.sub ? measureText(lyricOnly.sub, CAPTION_FONT) : 0;
    const width = Math.min(Math.max(text, subText), LIVE_LYRIC_MAX);
    fixed("lyric", width, () => <LiveLyric text={lyricOnly.main} textWidth={text} sub={lyricOnly.sub} subWidth={subText} width={width} paused={hovered || covered || !np?.isPlaying} />);
  }
  for (const id of closed.order) {
    if (!closed.parts[id] && id !== "readings") continue;
    // A running timer, a Discord call and gaming mode's readings stay next to the line; they only show while active anyway.
    if (lyricOnly && !besideLyric(id, gaming)) continue;
    if (!lyricOnly && musicOnly && !shownWhileMusicOnly(id, gaming, !!titleLyric)) continue;
    if (id === "timer" && running) fixed(id, timerWidth(timer.get().duration), () => <TimerPart paused={covered} />);
    else if (id === "discord" && call) fixed(id, discordWidth(speakers), () => <DiscordPart call={call} paused={covered} showSpeakers={speakers} />);
    else if (id === "equalizer" && np && playing) fixed(id, 16, () => <Equalizer playing={np.isPlaying && !covered} />);
    else if (id === "github" && gh) fixed(id, githubWidth(gh.count), () => <GithubPart count={gh.count} level={gh.level} />);
    else if (id === "leetcode" && lc) fixed(id, leetcodeWidth(lc.count), () => <LeetcodePart count={lc.count} level={lc.level} />);
    else if (id === "weather" && weather) fixed(id, weatherWidth(), () => <WeatherPart now={weather} />);
    else if (id === "calendar" && next) fixed(id, nextEventWidth(next.text), () => <NextEventPart text={next.text} color={next.color} />);
    else if (id === "script" && scripted.length) fixed(id, scriptPartsWidth(scripted), () => <ScriptParts parts={scripted} />);
    else if (id === "screentime" && screen) fixed(id, screen.width, screen.draw);
    else if (id === "timeline" && day) fixed(id, day.width, day.draw);
    else if (id === "bluetooth" && bt) fixed(id, bt.width, bt.draw);
    else if (id === "downloads" && dl.length) {
      const caption = downloadsCaption(dl);
      fixed(id, downloadsWidth(caption), () => <DownloadsPart list={dl} caption={caption} />);
    }
    else if (id === "clock") fixed(id, clockWidth(closed.clockSeconds, h12, closed.clockDate), () => <Clock seconds={closed.clockSeconds} h12={h12} date={closed.clockDate} paused={covered} />);
    else if (id === "title" && caption) {
      const text = measureText(caption);
      const subText = titleLyric?.sub ? measureText(titleLyric.sub, CAPTION_FONT) : 0;
      parts.push({ item: { id, kind: "title", text: Math.max(text, subText) }, draw: (p) => titleLyric
        ? <LiveLyric text={caption} textWidth={text} sub={titleLyric.sub} subWidth={subText} width={p.width} paused={hovered || covered || !np?.isPlaying} />
        : <Marquee key={caption} text={caption} textWidth={text} width={p.width} paused={hovered || covered || !np?.isPlaying} endless={music.titleLoop} /> });
    } else if (id === "rings" && rings.length) {
      parts.push({
        item: { id, kind: "carousel", items: rings.map(() => RING), gap: RING_GAP },
        draw: (p) => <Carousel items={rings.map((r) => <Ring key={r.id} id={r.id} {...ringProps(r)} />)} gap={RING_GAP} window={p.window!} width={p.width} paused={hovered || covered} />,
      });
    } else if (id === "readings" && readings.length) {
      // useReadings already leaves the part out when it is off and gaming is not forcing it on.
      parts.push({
        item: { id, kind: "carousel", items: readings.map((r) => readingWidth(r.id, !!r.reserveTime)), gap: READING_GAP },
        draw: (p) => <Carousel items={readings.map((r) => <ReadingView key={r.id} reading={r} />)} gap={READING_GAP} window={p.window!} width={p.width} paused={hovered || covered} />,
      });
    }
  }
  if (awakeOn) fixed("awake", 13, () => <Coffee size={13} weight="fill" className="text-label-2" aria-label={t("PC bleibt wach")} />);
  if (scheduledPower) {
    fixed("powerTimer", POWER_RING, () => <PowerTimerRing timer={scheduledPower} />);
  }
  if (dots.length) fixed("privacy", dotsWidth(dots.length), () => <Dots dots={dots} />);

  const items = parts.map((p) => p.item);
  // Device pixels per px of the row as drawn; an even number of them, so the centred row starts on a whole one.
  const dpi = (window.devicePixelRatio || 1) * scale;
  const width = Math.min(room, (Math.ceil((naturalWidth(items) * dpi) / 2 - 1e-9) * 2) / dpi);
  const plan = planVisible(items, width, dpi);
  useLayoutEffect(() => onWidth(width), [width, onWidth]);

  // Choosing other parts fades the whole row over; parts coming and going while it stays the same grow and shrink.
  const chosen = `${closed.order.filter((id) => closed.parts[id]).join()}|${Object.values(closed.readings).join()}|${closed.clockSeconds}|${closed.clockDate}`;
  return (
    <motion.div
      // Faded out under a notice: no longer a target for a click or a hover (Notch.tsx partTarget).
      data-covered={covered ? "" : undefined}
      className="absolute top-0 left-1/2 h-[30px]"
      style={{ width, marginLeft: -width / 2 }}
      initial={{ opacity: 0 }}
      // Under a notice the row only fades out: it stays mounted, so its polling goes on, but its cycles, clock and equalizers rest.
      animate={covered ? { opacity: 0, transition: content.exit } : { opacity: 1, transition: content.enter }}
      exit={{ opacity: 0, transition: content.exit }}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      <AnimatePresence initial={false}>
        {/* Parts sit at offsets from the centre, which stays put while the row's width changes. */}
        <motion.div key={chosen} className="absolute inset-y-0 left-1/2 w-0" initial={{ opacity: 0 }} animate={{ opacity: 1, transition: fade }} exit={{ opacity: 0, transition: fade }}>
          <AnimatePresence initial={false}>
            {plan.parts.map((p) => (
              <Slot key={p.id} x={p.left + p.width / 2 - width / 2} width={p.width} tool={partTool(p.id)}>
                {parts.find((x) => x.item.id === p.id)!.draw(p)}
              </Slot>
            ))}
          </AnimatePresence>
        </motion.div>
      </AnimatePresence>
    </motion.div>
  );
}

/**
 * A part's room. It grows in from 0.82 with the opacity going as the square of its progress, and shrinks out the same way.
 * `x` is its centre: the spring moves that, and the width changes at once around it, so no layout runs per frame.
 * `tool`: the tool a click or a hover over it opens (Notch.tsx reads data-open).
 */
function Slot({ x, width, tool, children }: { x: number; width: number; tool: string | null; children: ReactNode }) {
  const scale = useMotionValue(1);
  const opacity = useTransform(scale, (v) => Math.max(0, (v - 0.82) / 0.18) ** 2);
  return (
    <motion.div
      data-open={tool ?? undefined}
      className="absolute inset-y-0 flex items-center justify-center"
      style={{ scale, opacity, width, marginLeft: -width / 2 }}
      initial={{ scale: 0.82, x }}
      animate={{ scale: 1, x }}
      exit={{ scale: 0.82 }}
      transition={{ default: springs.morph, scale: springs.snappy }}
    >
      {children}
    </motion.div>
  );
}
