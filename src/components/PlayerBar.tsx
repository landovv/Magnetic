import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Heart,
  Shuffle,
  SkipBack,
  SkipForward,
  Play,
  Pause,
  Repeat,
  Repeat1,
  Volume2,
  VolumeX,
  ListMusic,
  FileText,
  Loader2,
} from "lucide-react";
import { getPlayInfo } from "../data/registry";
import { Cover } from "./Cover";
import { smallThumb } from "../lib/thumbs";
import { Seek, Level, Spectrum } from "./viz";
import { trackPeaks } from "../audio/engine";
import { springStep, springSettled, SPRING_STIFFNESS, ENTRANCE_DAMPING, type Spring } from "../lib/spring";
import { usePlayer } from "../store/player";
import { useLibrary } from "../store/library";
import { useNav } from "../store/nav";
import { useSettings } from "../store/settings";
import { useNowTabs } from "../store/nowTabs";
import { formatTime } from "../lib/format";

export function PlayerBar() {
  const trackId = usePlayer((s) => s.queue[s.index]);
  const index = usePlayer((s) => s.index);
  const playing = usePlayer((s) => s.playing);
  const buffering = usePlayer((s) => s.buffering);
  const position = usePlayer((s) => s.position);
  const duration = usePlayer((s) => s.duration);
  const volume = usePlayer((s) => s.volume);
  const muted = usePlayer((s) => s.muted);
  const repeat = usePlayer((s) => s.repeat);
  const shuffle = usePlayer((s) => s.shuffle);
  const { toggle, next, prev, seekFraction, setVolume, toggleMute, cycleRepeat, toggleShuffle } = usePlayer();
  const go = useNav((s) => s.go);
  const visualizer = useSettings((s) => s.visualizer);

  // The rendered track lags the live one by one quick dip: on a track change
  // the block first sinks below the bar (hiding the swap of the cover and the
  // text), and only then the new cover springs up into place.
  const [shown, setShown] = useState<{ id?: string; index: number }>({ id: trackId, index });
  const shownId = shown.id;
  const shownIndex = shown.index;

  const info = shownId ? getPlayInfo(shownId) : undefined;
  const liked = useLibrary((s) => (shownId ? s.liked.includes(shownId) : false));
  const toggleLike = useLibrary((s) => s.toggleLike);
  const peaks = useMemo(() => (shownId ? trackPeaks(shownId, 110) : []), [shownId]);
  const progress = duration > 0 ? Math.min(1, position / duration) : 0;
  const coverSeed = info?.id ?? "empty";
  const isLocal = info?.id.startsWith("local:") ?? false;

  const coverRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const entrance = useRef<Spring & { frame: number }>({ y: 0, v: 0, target: 0, frame: 0 });
  const nowY = useRef(0); // current translateY of the rendered elements
  const dip = useRef({ frame: 0 });

  const still = () =>
    document.documentElement.dataset.motion === "reduced" ||
    (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false);

  // Phase 1: a quick press down, then the content swaps at the bottom of the
  // dip — the reversal hides the change of the cover and the text.
  useLayoutEffect(() => {
    const cover = coverRef.current;
    const text = textRef.current;
    const liveKey = `${trackId ?? "none"}:${index}`;
    const shownKey = `${shownId ?? "none"}:${shownIndex}`;
    if (liveKey === shownKey) return;

    cancelAnimationFrame(dip.current.frame);
    cancelAnimationFrame(entrance.current.frame);
    if (still() || !cover || !text) {
      setShown({ id: trackId, index });
      return;
    }

    const fromY = nowY.current;
    const start = performance.now();
    const step = (now: number) => {
      // rAF timestamps can lag performance.now() slightly; clamp so a negative
      // t can never square into a huge positive step.
      const t = Math.max(0, Math.min(1, (now - start) / 140));
      const k = t * t; // ease-in: a quick press down
      const y = fromY + (14 - fromY) * k;
      const opacity = Math.max(0.75, 1 - 0.25 * k); // dim slightly, never vanish
      nowY.current = y;
      cover.style.transform = `translateY(${y}px)`;
      cover.style.opacity = String(opacity);
      text.style.transform = `translateY(${y}px)`;
      text.style.opacity = String(opacity);
      if (t >= 1) {
        // Swap at the bottom of the dip: the reversal hides the change.
        const state = usePlayer.getState();
        setShown({ id: state.queue[state.index], index: state.index });
        return;
      }
      dip.current.frame = requestAnimationFrame(step);
    };
    dip.current.frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(dip.current.frame);
  }, [trackId, index, shownId, shownIndex]);

  // Phase 2: the entrance spring — same physics as the sidebar pill. The new
  // cover and title start 38px low and spring up past their slot and settle.
  useLayoutEffect(() => {
    const cover = coverRef.current;
    const text = textRef.current;
    if (!cover || !text) return;
    const st = entrance.current;
    cancelAnimationFrame(st.frame);

    const apply = () => {
      const opacity = Math.max(0, Math.min(1, 1 - st.y / 12));
      nowY.current = st.y;
      cover.style.transform = `translateY(${st.y}px)`;
      cover.style.opacity = String(opacity);
      text.style.transform = `translateY(${st.y}px)`;
      text.style.opacity = String(opacity);
    };

    if (still()) {
      st.y = 0;
      st.v = 0;
      st.target = 0;
      apply();
      return;
    }

    st.y = 38;
    st.v = 0;
    st.target = 0;
    apply();
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.max(0, Math.min((now - last) / 1000, 1 / 30));
      last = now;
      springStep(st, dt, SPRING_STIFFNESS, ENTRANCE_DAMPING);
      apply();
      if (springSettled(st)) {
        st.y = 0;
        st.v = 0;
        nowY.current = 0;
        cover.style.transform = "";
        cover.style.opacity = "";
        text.style.transform = "";
        text.style.opacity = "";
        return;
      }
      st.frame = requestAnimationFrame(step);
    };
    st.frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(st.frame);
  }, [shownId, shownIndex]);

  return (
    <footer className="player">
      <div className="now">
        {info ? (
          <>
            <div
              key={`${shownId ?? "none"}:${shownIndex}`}
              ref={coverRef}
              className="now__cover"
              onClick={() => go({ name: "now" })}
              role="button"
              tabIndex={0}
              aria-label="Открыть проигрыватель"
            >
              <Cover seed={coverSeed} thumb={smallThumb(info.thumb)} detail={false} />
            </div>
            <div key={`${shownId ?? "none"}:${shownIndex}:text`} ref={textRef} className="now__text">
              <div className="now__title">{info.title}</div>
              <div className="now__artist">
                {info.artist}
                {isLocal ? " · локальный файл" : info.ytId ? " · YouTube" : info.vkId ? " · VK" : info.ya ? " · Яндекс Музыка" : ""}
                {buffering ? " · загрузка…" : ""}
              </div>
            </div>
            {!isLocal && (
              <button
                key={`${shownId ?? "none"}:${shownIndex}:like`}
                className={`iconbtn now__like${liked ? " is-on like-on" : ""}`}
                aria-label={liked ? "Убрать из любимых" : "В любимые"}
                aria-pressed={liked}
                onClick={() => shownId && toggleLike(shownId)}
              >
                <Heart size={18} fill={liked ? "currentColor" : "none"} />
              </button>
            )}
          </>
        ) : (
          <div className="now__empty">Ничего не играет. Выберите плейлист или включите «Мою волну»</div>
        )}
      </div>

      <div className="player__center">
        <div className="transport">
          <button className={`iconbtn${shuffle ? " is-on" : ""}`} aria-label="Перемешать" aria-pressed={shuffle} onClick={toggleShuffle}>
            <Shuffle size={18} />
          </button>
          <button className="iconbtn" aria-label="Предыдущий трек" onClick={prev}>
            <SkipBack size={20} fill="currentColor" />
          </button>
          <button
            className="playbtn"
            aria-label={buffering ? "Загрузка" : playing ? "Пауза" : "Играть"}
            onClick={toggle}
            disabled={!info || buffering}
          >
            {buffering ? <Loader2 className="spin" /> : playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
          </button>
          <button className="iconbtn" aria-label="Следующий трек" onClick={() => next(false)}>
            <SkipForward size={20} fill="currentColor" />
          </button>
          <button
            className={`iconbtn${repeat !== "off" ? " is-on" : ""}`}
            aria-label={repeat === "one" ? "Повтор одного" : repeat === "all" ? "Повтор списка" : "Повтор выключен"}
            onClick={cycleRepeat}
          >
            {repeat === "one" ? <Repeat1 size={18} /> : <Repeat size={18} />}
          </button>
        </div>

        <div className="progress">
          <span className="time">{formatTime(position)}</span>
          <Seek peaks={peaks} progress={progress} onSeek={seekFraction} disabled={!info} />
          <span className="time">{formatTime(duration)}</span>
        </div>
      </div>

      <div className="player__right">
        <button
          className="iconbtn"
          aria-label="Текст песни"
          onClick={() => {
            useNowTabs.getState().setTab("lyrics");
            go({ name: "now" });
          }}
        >
          <FileText size={18} />
        </button>
        <button
          className="iconbtn"
          aria-label="Очередь"
          onClick={() => {
            useNowTabs.getState().setTab("queue");
            go({ name: "now" });
          }}
        >
          <ListMusic size={18} />
        </button>
        {visualizer !== "off" && (
          <div className="level">
            <div className="level__label">
              <span>сигнал</span>
              <span>{playing ? "в эфире" : "тишина"}</span>
            </div>
            {visualizer === "bars" ? <Spectrum active={playing} /> : <Level active={playing} />}
          </div>
        )}
        <Volume value={volume} muted={muted} onChange={setVolume} onToggle={toggleMute} />
      </div>
    </footer>
  );
}

function Volume({
  value,
  muted,
  onChange,
  onToggle,
}: {
  value: number;
  muted: boolean;
  onChange: (v: number) => void;
  onToggle: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const shown = muted ? 0 : value;

  const from = (clientX: number) => {
    const el = ref.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  return (
    <div className="volume">
      <button className="iconbtn" aria-label={muted ? "Включить звук" : "Выключить звук"} onClick={onToggle}>
        {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
      </button>
      <div
        className="volume__track"
        ref={ref}
        role="slider"
        aria-label="Громкость"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(shown * 100)}
        tabIndex={0}
        onPointerDown={(e) => {
          dragging.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          onChange(from(e.clientX));
        }}
        onPointerMove={(e) => {
          if (dragging.current) onChange(from(e.clientX));
        }}
        onPointerUp={(e) => {
          dragging.current = false;
          e.currentTarget.releasePointerCapture?.(e.pointerId);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") onChange(Math.min(1, value + 0.05));
          if (e.key === "ArrowLeft") onChange(Math.max(0, value - 0.05));
        }}
      >
        <div className="volume__bg" />
        <div className="volume__fill" style={{ width: `${shown * 100}%` }} />
        <div className="volume__knob" style={{ left: `${shown * 100}%` }} />
      </div>
    </div>
  );
}