import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { RefreshCw } from "lucide-react";
import { usePlayer } from "../store/player";
import { useSettings } from "../store/settings";
import { inTauri, trackLyrics } from "../lib/tauri";
import { springStep, springSettled } from "../lib/spring";
import { formatTime } from "../lib/format";
import catGif from "../assets/cat.gif";

type Line = { time: number; text: string };

type State =
  | { status: "loading" }
  | { status: "empty"; detail: string }
  | { status: "ready"; lines: Line[]; synced: boolean };

/** Session cache of parsed lyrics, keyed by track identity. */
const memoCache = new Map<string, State>();

/** Parses timed lyrics (LRC). Lines without timestamps are kept as-is so a
 *  malformed file still reads like plain text. */
function parseLrc(raw: string): Line[] {
  const lines: Line[] = [];
  for (const row of raw.split(/\r?\n/)) {
    const text = row.replace(/\[[^\]]*\]/g, "").trim();
    if (!text) continue;
    const stamps = [...row.matchAll(/\[(\d+):(\d+(?:[.:]\d+)?)\]/g)];
    if (!stamps.length) {
      lines.push({ time: -1, text });
      continue;
    }
    for (const stamp of stamps) {
      const seconds = Number(stamp[1]) * 60 + parseFloat(stamp[2].replace(":", "."));
      lines.push({ time: seconds, text });
    }
  }
  return lines.sort((a, b) => a.time - b.time);
}

function plainLines(raw: string): Line[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((text) => ({ time: -1, text }));
}

type Props = {
  artist: string;
  title: string;
  album?: string;
  duration: number;
};

/** The lyrics panel for the shown track: plain text, or synced lines that roll
 *  to the current one with the same spring the rest of the player uses. */
export function Lyrics({ artist, title, album, duration }: Props) {
  const position = usePlayer((s) => s.position);
  const reduceMotion = useSettings((s) => s.reduceMotion);
  // Parsed results are kept in memory so reopening the panel shows the text
  // immediately instead of flashing the loading skeleton again.
  const cacheKey = `${artist}|${title}|${album ?? ""}|${Math.round(duration)}`;
  const [state, setState] = useState<State>(
    () => memoCache.get(cacheKey) ?? { status: "loading" },
  );
  const [attempt, setAttempt] = useState(0);
  const forceRef = useRef(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<(HTMLParagraphElement | null)[]>([]);
  const [following, setFollowing] = useState(true);
  const pauseFollow = useRef(0);
  const motion = useRef({ y: 0, v: 0, target: 0, frame: 0 });

  useEffect(() => {
    setFollowing(true);
    lineRefs.current = [];
    const cached = memoCache.get(cacheKey);
    if (cached) {
      setState(cached);
      return;
    }
    if (!inTauri) {
      const empty: State = { status: "empty", detail: "Текст доступен в приложении" };
      memoCache.set(cacheKey, empty);
      setState(empty);
      return;
    }
    let alive = true;
    setState({ status: "loading" });
    const force = forceRef.current;
    forceRef.current = false;
    trackLyrics(artist, title, album, duration, force)
      .then(({ text, synced }) => {
        if (!alive) return;
        let next: State;
        if (synced) {
          const lines = parseLrc(text).filter((line) => line.time >= 0);
          next = lines.length
            ? { status: "ready", lines, synced: true }
            : { status: "ready", lines: plainLines(text), synced: false };
        } else {
          next = { status: "ready", lines: plainLines(text), synced: false };
        }
        memoCache.set(cacheKey, next);
        setState(next);
      })
      .catch((error) => {
        if (!alive) return;
        const detail = typeof error === "string" ? error : "Текст не найден";
        const next: State = { status: "empty", detail };
        memoCache.set(cacheKey, next);
        setState(next);
      });
    return () => {
      alive = false;
    };
  }, [cacheKey, artist, title, album, duration, attempt]);

  const active = useMemo(() => {
    if (state.status !== "ready" || !state.synced) return -1;
    let found = -1;
    for (let i = 0; i < state.lines.length; i++) {
      if (state.lines[i].time <= position + 0.3) found = i;
      else break;
    }
    return found;
  }, [state, position]);

  const stopSpring = () => {
    if (motion.current.frame) cancelAnimationFrame(motion.current.frame);
    motion.current.frame = 0;
  };

  // Glide the list so the current line sits in the middle: instead of jumping
  // with scrollIntoView, the scroll offset itself runs the player's spring.
  useEffect(() => {
    const box = boxRef.current;
    const line = lineRefs.current[active];
    if (active < 0 || !following || !box || !line) return;

    const max = Math.max(0, box.scrollHeight - box.clientHeight);
    const target = Math.max(
      0,
      Math.min(max, line.offsetTop + line.offsetHeight / 2 - box.clientHeight / 2),
    );
    const m = motion.current;

    if (!m.frame) {
      // The listener may have scrolled by hand: start from where they are now.
      m.y = box.scrollTop;
      m.v = 0;
    }
    m.target = target;

    if (reduceMotion) {
      stopSpring();
      box.scrollTop = target;
      m.y = target;
      m.v = 0;
      return;
    }

    if (m.frame) return;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.max(0, Math.min((now - last) / 1000, 1 / 30));
      last = now;
      springStep(m, dt);
      box.scrollTop = m.y;
      if (springSettled(m)) {
        box.scrollTop = m.target;
        m.y = m.target;
        m.v = 0;
        m.frame = 0;
        return;
      }
      m.frame = requestAnimationFrame(tick);
    };
    m.frame = requestAnimationFrame(tick);
  }, [active, following, reduceMotion]);

  useEffect(() => stopSpring, []);

  const onWheel = () => {
    stopSpring();
    setFollowing(false);
    window.clearTimeout(pauseFollow.current);
    pauseFollow.current = window.setTimeout(() => setFollowing(true), 5000);
  };

  const retry = () => {
    memoCache.delete(cacheKey);
    forceRef.current = true;
    setState({ status: "loading" });
    setAttempt((n) => n + 1);
  };

  useEffect(() => () => window.clearTimeout(pauseFollow.current), []);

  if (state.status === "loading") {
    return (
      <div className="lyrics lyrics--loading" aria-busy="true">
        <div className="lyrics__skeleton" style={{ width: "82%" }} />
        <div className="lyrics__skeleton" style={{ width: "64%" }} />
        <div className="lyrics__skeleton" style={{ width: "74%" }} />
        <div className="lyrics__skeleton" style={{ width: "55%" }} />
        <div className="lyrics__skeleton" style={{ width: "70%" }} />
        <div className="lyrics__skeleton" style={{ width: "48%" }} />
      </div>
    );
  }

  if (state.status === "empty") {
    const instrumental = state.detail === "Инструментал";
    return (
      <div className="lyrics lyrics--note">
        <div className="lyrics__cat" aria-hidden>
          <img src={catGif} alt="" draggable={false} />
        </div>
        <div className="lyrics__empty-title">{instrumental ? "Инструментал" : "Текст не найден"}</div>
        <div className="lyrics__empty-hint">
          {instrumental ? "Слов нет — только музыка." : "Слушайте — музыка скажет больше."}
        </div>
        {(album || duration > 0) && (
          <div className="lyrics__empty-meta">
            {[album, duration > 0 ? formatTime(duration) : null].filter(Boolean).join(" · ")}
          </div>
        )}
        {inTauri && !instrumental && (
          <button type="button" className="lyrics__retry" onClick={retry}>
            <RefreshCw size={13} />
            Попробовать снова
          </button>
        )}
      </div>
    );
  }

  return (
    <div className={`lyrics${state.synced ? " lyrics--synced" : ""}`} ref={boxRef} onWheel={onWheel}>
      {state.lines.map((line, index) => {
        const isActive = state.synced && index === active;
        const distance = active >= 0 ? Math.abs(index - active) : 0;
        return (
          <p
            key={index}
            ref={(el) => {
              lineRefs.current[index] = el;
            }}
            className={`lyrics__line${isActive ? " is-active" : ""}${
              state.synced && index < active ? " is-sung" : ""
            }`}
            style={
              {
                "--d": Math.min(distance, 8),
                "--i": Math.min(index, 18),
              } as CSSProperties
            }
            onClick={() => {
              if (state.synced) usePlayer.getState().seek(line.time);
            }}
            title={state.synced ? "Перейти к этому месту" : undefined}
          >
            <span className="lyrics__text">{line.text}</span>
          </p>
        );
      })}
    </div>
  );
}