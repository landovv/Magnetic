import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { Heart, Disc3 } from "lucide-react";
import { getPlayInfo } from "../data/registry";
import { Spectrum, Wave } from "../components/viz";
import { Cover } from "../components/Cover";
import { Lyrics } from "../components/Lyrics";
import { largeThumb, smallThumb } from "../lib/thumbs";
import { springStep, springSettled } from "../lib/spring";
import { usePlayer } from "../store/player";
import { useLibrary } from "../store/library";
import { useSettings } from "../store/settings";
import { useNowTabs } from "../store/nowTabs";
import { formatTime } from "../lib/format";

/** Rows mounted above and below the viewport in the queue. */
const QUEUE_OVERSCAN = 10;
/** The queue window advances in chunks (see Tracklist for the reason). */
const QUEUE_STEP = 5;
/* .qrow rows use --row-h and the list adds a 2px gap between them. */
const QUEUE_GAP = 2;

type QueueRowProps = {
  id: string;
  index: number;
  current: boolean;
  playing: boolean;
  queue: string[];
  contextLabel: string;
  playFrom: (ids: string[], startIndex: number, label?: string) => void;
};

/** A queue row is memoized so scrolling the window only mounts the rows that
 *  actually entered the viewport — the rows already on screen are untouched. */
const QueueRow = memo(function QueueRow({
  id,
  index,
  current,
  playing,
  queue,
  contextLabel,
  playFrom,
}: QueueRowProps) {
  const row = getPlayInfo(id);
  const label = row?.title ?? "Локальный файл";
  return (
    <button
      className={`qrow${current ? " is-current" : ""}`}
      style={{ "--i": Math.min(index, 18) } as CSSProperties}
      onClick={() => playFrom(queue, index, contextLabel)}
    >
      <span className="row__lead">
        {current && playing ? (
          <span className="weq">
            <span />
            <span />
            <span />
          </span>
        ) : (
          index + 1
        )}
      </span>
      <span className="qrow__cover">
        <Cover seed={id} thumb={smallThumb(row?.thumb)} detail={false} />
      </span>
      <span>
        <span className="qrow__title">{label}</span>
        <span className="qrow__artist">{row?.artist ?? ""}</span>
      </span>
      <span className="qrow__dur mono">{row?.duration ? formatTime(row.duration) : "—"}</span>
    </button>
  );
});

export function NowPlayingView() {
  const trackId = usePlayer((s) => s.queue[s.index]);
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const playing = usePlayer((s) => s.playing);
  const contextLabel = usePlayer((s) => s.contextLabel);
  const currentDuration = usePlayer((s) => s.duration);
  const playFrom = usePlayer((s) => s.playFrom);
  const tab = useNowTabs((s) => s.tab);
  const setTab = useNowTabs((s) => s.setTab);

  // The deck lags the live track by one blur transition: the old cover blurs
  // out, the swap happens inside the blur, and the new one sharpens in.
  const [shown, setShown] = useState<{ id?: string; index: number }>({ id: trackId, index });
  const shownId = shown.id;
  const shownIndex = shown.index;

  const liked = useLibrary((s) => (shownId ? s.liked.includes(shownId) : false));
  const toggleLike = useLibrary((s) => s.toggleLike);

  const info = shownId ? getPlayInfo(shownId) : undefined;
  const visualizer = useSettings((s) => s.visualizer);
  /** Density changes the row height, so the queue window has to be re-measured. */
  const density = useSettings((s) => s.density);
  const coverSeed = info?.id ?? "empty";

  const coverRef = useRef<HTMLDivElement>(null);
  const swapTimer = useRef(0);

  // The queue pill: same damped spring as the sidebar, retargeting mid-flight.
  // The queue is virtualized, so the target is computed from the row pitch
  // instead of reading the (possibly unmounted) current row from the DOM.
  const queueRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const motion = useRef({ y: 0, v: 0, target: 0, frame: 0, visible: false });
  const [queueRange, setQueueRange] = useState({ start: 0, end: 0 });
  const [queueRowH, setQueueRowH] = useState(52);

  // Sliding pill for the "Очередь / Текст" switch: same spring as the sidebar.
  const tabsRef = useRef<HTMLDivElement>(null);
  const tabPillRef = useRef<HTMLSpanElement>(null);
  const tabMotion = useRef({
    x: { y: 0, v: 0, target: 0 },
    w: { y: 0, v: 0, target: 0 },
    frame: 0,
    placed: false,
  });
  const [entering, setEntering] = useState(true);

  useLayoutEffect(() => {
    const bar = tabsRef.current;
    const pill = tabPillRef.current;
    if (!bar || !pill) return;
    const m = tabMotion.current;

    const apply = () => {
      pill.style.transform = `translateX(${m.x.y}px)`;
      pill.style.width = `${m.w.y}px`;
    };

    const place = () => {
      const active = bar.querySelector<HTMLElement>(`[data-tab="${tab}"]`);
      if (!active) return;
      m.x.target = active.offsetLeft;
      m.w.target = active.offsetWidth;
      const still = document.documentElement.dataset.motion === "reduced";
      if (!m.placed || still) {
        if (m.frame) cancelAnimationFrame(m.frame);
        m.frame = 0;
        m.x.y = m.x.target;
        m.x.v = 0;
        m.w.y = m.w.target;
        m.w.v = 0;
        m.placed = true;
        apply();
        return;
      }
      if (m.frame) return;
      let last = performance.now();
      const tick = (now: number) => {
        const dt = Math.max(0, Math.min((now - last) / 1000, 1 / 30));
        last = now;
        springStep(m.x, dt);
        springStep(m.w, dt);
        apply();
        if (springSettled(m.x) && springSettled(m.w)) {
          m.x.y = m.x.target;
          m.x.v = 0;
          m.w.y = m.w.target;
          m.w.v = 0;
          m.frame = 0;
          apply();
          return;
        }
        m.frame = requestAnimationFrame(tick);
      };
      m.frame = requestAnimationFrame(tick);
    };

    place();
    const observer = new ResizeObserver(place);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      if (tabMotion.current.frame) cancelAnimationFrame(tabMotion.current.frame);
      tabMotion.current.frame = 0;
    };
  }, [tab]);

  // Rows rise into place when the queue is shown, mirroring the lyrics entrance.
  useEffect(() => {
    if (tab !== "queue") return;
    setEntering(true);
    const timer = window.setTimeout(() => setEntering(false), 900);
    return () => window.clearTimeout(timer);
  }, [tab]);

  useLayoutEffect(() => {
    const list = queueRef.current;
    if (!list) return;
    let frame = 0;
    const height = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--row-h")) || 52;
    const pitch = height + QUEUE_GAP;
    setQueueRowH(height);

    const measure = () => {
      frame = 0;
      const rawStart = Math.max(0, Math.floor(list.scrollTop / pitch) - QUEUE_OVERSCAN);
      const start = Math.floor(rawStart / QUEUE_STEP) * QUEUE_STEP;
      const visible = Math.ceil(list.clientHeight / pitch);
      const end = Math.min(queue.length, start + visible + QUEUE_OVERSCAN * 2);
      setQueueRange((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
    };

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };

    // Disable row hover while the list is moving: otherwise every row passing
    // under the pointer starts its own background transition and repaints.
    let idle = 0;
    const onScroll = () => {
      list.classList.add("is-scrolling");
      window.clearTimeout(idle);
      idle = window.setTimeout(() => list.classList.remove("is-scrolling"), 160);
      schedule();
    };

    measure();
    list.addEventListener("scroll", onScroll, { passive: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(list);
    window.addEventListener("resize", schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.clearTimeout(idle);
      list.removeEventListener("scroll", onScroll);
      observer.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [queue.length, density, tab]);

  useLayoutEffect(() => {
    const pill = pillRef.current;
    if (!pill) return;
    const m = motion.current;
    const height = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--row-h")) || 52;
    const pitch = height + QUEUE_GAP;

    if (index < 0 || index >= queue.length) {
      m.visible = false;
      if (m.frame) cancelAnimationFrame(m.frame);
      m.frame = 0;
      pill.style.opacity = "0";
      return;
    }

    const still =
      document.documentElement.dataset.motion === "reduced" ||
      (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false);

    pill.style.height = `${height}px`;
    m.target = index * pitch;

    const draw = () => {
      pill.style.transform = `translateY(${m.y}px)`;
    };
    const start = () => {
      if (m.frame) return;
      let last = performance.now();
      const tick = (now: number) => {
        const dt = Math.max(0, Math.min((now - last) / 1000, 1 / 30));
        last = now;
        springStep(m, dt);
        draw();
        if (springSettled(m)) {
          m.y = m.target;
          m.v = 0;
          draw();
          m.frame = 0;
          return;
        }
        m.frame = requestAnimationFrame(tick);
      };
      m.frame = requestAnimationFrame(tick);
    };

    if (!m.visible || still) {
      // Land where the row belongs instead of sliding in from the last one.
      if (m.frame) cancelAnimationFrame(m.frame);
      m.frame = 0;
      m.y = m.target;
      m.v = 0;
      m.visible = true;
      draw();
    } else {
      start();
    }
    pill.style.opacity = "1";
    return () => {
      if (m.frame) cancelAnimationFrame(m.frame);
      m.frame = 0;
    };
  }, [index, queue.length, tab]);

  const still = () =>
    document.documentElement.dataset.motion === "reduced" ||
    (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false);

  // Phase 1: blur the old cover while it stays fully visible, then swap the
  // content behind the blur — the color change is hidden by the blur itself.
  useLayoutEffect(() => {
    const liveKey = `${trackId ?? "none"}:${index}`;
    const shownKey = `${shownId ?? "none"}:${shownIndex}`;
    if (liveKey === shownKey) return;
    window.clearTimeout(swapTimer.current);
    const cover = coverRef.current;
    if (still() || !cover) {
      setShown({ id: trackId, index });
      return;
    }
    cover.style.transition = "filter 170ms ease";
    cover.style.filter = "blur(16px)";
    swapTimer.current = window.setTimeout(() => {
      const state = usePlayer.getState();
      setShown({ id: state.queue[state.index], index: state.index });
    }, 180);
    return () => window.clearTimeout(swapTimer.current);
  }, [trackId, index, shownId, shownIndex]);

  // Phase 2: the new cover mounts at the same blur level and sharpens in.
  useLayoutEffect(() => {
    const cover = coverRef.current;
    if (!cover) return;
    if (still()) return;
    cover.style.transition = "none";
    cover.style.filter = "blur(16px)";
    const raf = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        cover.style.transition = "filter 460ms ease";
        cover.style.filter = "";
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [shownId, shownIndex]);

  if (!info) {
    return (
      <div className="nowplaying">
        <div className="empty" style={{ gridColumn: "1 / -1" }}>
          <Disc3 />
          <div className="empty__title">Ничего не играет</div>
          <div>Включите «Мою волну» или откройте плейлист</div>
        </div>
      </div>
    );
  }

  const queueStart = Math.min(queueRange.start, Math.max(0, queue.length - 1));
  const queueEnd = Math.min(Math.max(queueRange.end, queueStart + 1), queue.length);

  return (
    <div className="nowplaying">
      <div>
        <div key={`${shownId ?? "none"}:${shownIndex}`} ref={coverRef} className="deck__cover">
          <Cover
            seed={coverSeed}
            thumb={largeThumb(info.thumb)}
            caption={info.albumTitle ? `${info.albumTitle}` : undefined}
          />
        </div>
        <div className="deck__meta">
          <div className="deck__eyebrow pagehead__eyebrow">Сейчас играет{contextLabel ? ` · ${contextLabel}` : ""}</div>
          <div key={`${shownId ?? "none"}:${shownIndex}:title`} className="deck__title">{info.title}</div>
          <div key={`${shownId ?? "none"}:${shownIndex}:artist`} className="deck__artist">{info.artist}</div>
          {!info.id.startsWith("local:") && (
            <button
              className={`btn${liked ? " like-on" : ""}`}
              style={{ marginTop: 18 }}
              onClick={() => shownId && toggleLike(shownId)}
            >
              <Heart size={16} fill={liked ? "currentColor" : "none"} />
              {liked ? "В любимых" : "В любимые"}
            </button>
          )}
        </div>
        {visualizer !== "off" && (
          <div className="deck__spectrum" aria-hidden>
            {visualizer === "bars" ? <Spectrum active={playing} /> : <Wave active={playing} />}
          </div>
        )}
      </div>

      <div className="queue">
        <div className="queue__head">
          <div className="tabs" role="tablist" aria-label="Очередь и текст" ref={tabsRef}>
            <span className="tabs__pill" ref={tabPillRef} aria-hidden />
            <button
              role="tab"
              data-tab="queue"
              aria-selected={tab === "queue"}
              className="tabs__opt"
              onClick={() => setTab("queue")}
            >
              Очередь
            </button>
            <button
              role="tab"
              data-tab="lyrics"
              aria-selected={tab === "lyrics"}
              className="tabs__opt"
              onClick={() => setTab("lyrics")}
            >
              Текст
            </button>
          </div>
          {tab === "queue" ? (
            <span className="section__sub">
              {index + 1} из {queue.length}
            </span>
          ) : null}
        </div>
        {tab === "lyrics" ? (
          <Lyrics
            key={shownId ?? "none"}
            artist={info.artist}
            title={info.title}
            album={info.albumTitle}
            duration={currentDuration || info.duration}
          />
        ) : (
        <div className={`queue__list${entering ? " is-entering" : ""}`} ref={queueRef}>
          <div
            style={{
              position: "relative",
              flex: "none",
              height: queue.length * queueRowH + Math.max(0, queue.length - 1) * QUEUE_GAP,
            }}
          >
            <span
              className="queue__pill"
              ref={pillRef}
              aria-hidden
              style={{ "--i": Math.min(index, 18) } as CSSProperties}
            />
            <div
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                transform: `translateY(${queueStart * (queueRowH + QUEUE_GAP)}px)`,
                display: "flex",
                flexDirection: "column",
                gap: QUEUE_GAP,
              }}
            >
              {queue.slice(queueStart, queueEnd).map((id, i) => {
                const rowIndex = queueStart + i;
                return (
                  <QueueRow
                    key={`${id}-${rowIndex}`}
                    id={id}
                    index={rowIndex}
                    current={rowIndex === index}
                    playing={playing}
                    queue={queue}
                    contextLabel={contextLabel}
                    playFrom={playFrom}
                  />
                );
              })}
            </div>
          </div>
        </div>
        )}
      </div>
    </div>
  );
}
