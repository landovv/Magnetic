import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Play } from "lucide-react";
import { getPlayInfo } from "../data/registry";
import { Segmented } from "../components/controls";
import { Cover } from "../components/Cover";
import { Lyrics } from "../components/Lyrics";
import { largeThumb, mediumThumb } from "../lib/thumbs";
import { pluralRu } from "../lib/format";
import { useLibrary } from "../store/library";
import { usePlayer } from "../store/player";
import { useSettings } from "../store/settings";
import { useNav } from "../store/nav";
import { useToast } from "../store/toast";
import { buildWave } from "../lib/wave";
import { fetchYandexWave } from "../lib/yandexWave";
import { springStep, springSettled } from "../lib/spring";

export function WaveView() {
  const playing = usePlayer((s) => s.playing);
  const playFrom = usePlayer((s) => s.playFrom);
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const currentDuration = usePlayer((s) => s.duration);
  const trackId = queue[index];
  const waveDiversity = useSettings((s) => s.waveDiversity);
  const setSettings = useSettings((s) => s.set);
  const showToast = useToast((s) => s.show);
  const go = useNav((s) => s.go);
  const playable = useLibrary(
    (s) =>
      s.importedTracks.length +
      s.userPlaylists.reduce((n, p) => n + p.trackIds.length, 0) +
      s.youtubePlaylists.reduce((n, p) => n + p.tracks.length, 0) +
      s.vkPlaylists.reduce((n, p) => n + p.tracks.length, 0),
  );

  // The cover/ambient/text lag the live track by one blur swap, exactly like the
  // deck: the old cover blurs out, the swap happens behind the blur, and the new
  // one sharpens in instead of snapping over.
  const [shown, setShown] = useState<{ id?: string; index: number }>({ id: trackId, index });
  const shownId = shown.id;
  const shownIndex = shown.index;
  const info = shownId ? getPlayInfo(shownId) : undefined;

  const artRef = useRef<HTMLButtonElement>(null);
  const ambientRef = useRef<HTMLDivElement>(null);
  const swapTimer = useRef(0);

  const liveKey = `${trackId ?? "none"}:${index}`;
  const shownKey = `${shownId ?? "none"}:${shownIndex}`;

  const still = () =>
    document.documentElement.dataset.motion === "reduced" ||
    (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false);

  // Phase 1: blur the current cover (and fade the ambient wash) while it is still
  // fully visible, then swap the content behind the blur.
  useLayoutEffect(() => {
    if (liveKey === shownKey) return;
    window.clearTimeout(swapTimer.current);
    const art = artRef.current;
    if (still() || !art) {
      setShown({ id: trackId, index });
      return;
    }
    art.style.transition = "filter 170ms ease, transform var(--art-lift)";
    art.style.filter = "blur(18px)";
    const amb = ambientRef.current;
    if (amb) {
      amb.style.transition = "opacity 170ms ease";
      amb.style.opacity = "0";
    }
    swapTimer.current = window.setTimeout(() => {
      const state = usePlayer.getState();
      setShown({ id: state.queue[state.index], index: state.index });
    }, 180);
    return () => window.clearTimeout(swapTimer.current);
  }, [liveKey, shownKey]);

  // Phase 2: the new cover mounts at the same blur level and sharpens in.
  useLayoutEffect(() => {
    const art = artRef.current;
    if (!art) return;
    const amb = ambientRef.current;
    if (still()) {
      art.style.filter = "";
      if (amb) amb.style.opacity = "";
      return;
    }
    art.style.transition = "none";
    art.style.filter = "blur(18px)";
    if (amb) {
      amb.style.transition = "none";
      amb.style.opacity = "0";
    }
    const raf = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        art.style.transition = "filter 460ms ease, transform var(--art-lift)";
        art.style.filter = "";
        if (amb) {
          amb.style.transition = "opacity 460ms ease";
          amb.style.opacity = "";
        }
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [shownId, shownIndex]);

  const hasQueue = queue.length > 0 && Boolean(info);
  const ahead = Math.max(0, queue.length - index - 1);

  // The strip is a timeline: the current card is pinned at the left edge,
  // played tracks stay reachable behind it and the upcoming tracks extend to
  // the right. `stripIndex` lags the live index by one glide. The rendered
  // window is lazy: it grows in both directions as the strip is scrolled and
  // drops far off-screen cards, so the whole queue is reachable while the DOM
  // stays light.
  const HISTORY = 20; // played tracks kept behind the anchor
  const OVERSCAN = 14; // cards kept rendered ahead of the anchor
  const [stripIndex, setStripIndex] = useState(index);
  const [win, setWin] = useState(() => ({
    start: Math.max(0, index - HISTORY),
    end: Math.min(queue.length, Math.max(index + 1 + OVERSCAN, 1)),
  }));
  const strip = useMemo(() => {
    const start = Math.max(0, win.start);
    const end = Math.max(start, Math.min(queue.length, win.end));
    const items: { id: string; info: NonNullable<ReturnType<typeof getPlayInfo>>; at: number }[] = [];
    for (let i = start; i < end; i++) {
      const entry = getPlayInfo(queue[i]);
      if (entry) items.push({ id: queue[i], info: entry, at: i });
    }
    return { items, start, end };
  }, [queue, win]);

  const rowRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const glideRef = useRef({ y: 0, v: 0, target: 0, frame: 0, active: false, at: -1 });
  const wheelRef = useRef({ y: 0, v: 0, target: 0, frame: 0 });
  const queueLenRef = useRef(queue.length);
  queueLenRef.current = queue.length;
  const stripIndexRef = useRef(stripIndex);
  stripIndexRef.current = stripIndex;
  const winRef = useRef(win);
  winRef.current = win;

  // Scrolling to the end of the queue asks Yandex for more tracks, throttled so
  // the pool isn't hammered while the strip is being browsed.
  const refillAt = useRef(0);
  const refillBusy = useRef(false);
  const refillDry = useRef(0);
  const maybeRefill = () => {
    const state = usePlayer.getState();
    if (state.contextLabel !== "Моя волна") return;
    if (refillBusy.current) return;
    const now = performance.now();
    if (now - refillAt.current < (refillDry.current > 0 ? 5000 : 2000)) return;
    refillAt.current = now;
    refillBusy.current = true;
    void fetchYandexWave(undefined, 4)
      .then((ids) => {
        refillBusy.current = false;
        if (ids?.length) {
          refillDry.current = 0;
          usePlayer.getState().appendToQueue(ids);
        } else {
          refillDry.current += 1;
        }
      })
      .catch(() => {
        refillBusy.current = false;
      });
  };

  /** Card width plus gap: the distance one queue position covers. */
  const pitchOf = (el: HTMLElement) => {
    const first = el.querySelector<HTMLElement>(".wave-card");
    const gap = parseFloat(getComputedStyle(el).columnGap) || 0;
    return (first ? first.getBoundingClientRect().width : 148) + gap;
  };

  // Keep runway ahead of the anchor (also fills the window on the first wave).
  useLayoutEffect(() => {
    setWin((w) => {
      const need = stripIndex + 1 + OVERSCAN;
      if (w.end < need) return { ...w, end: Math.min(queue.length, Math.max(need, 1)) };
      return w;
    });
  }, [stripIndex, queue.length]);

  // When the window start moves (extension or trim), shift scrollLeft the other
  // way so the visible cards stay exactly where they are.
  const prevStartRef = useRef(strip.start);
  useLayoutEffect(() => {
    const el = rowRef.current;
    const prev = prevStartRef.current;
    prevStartRef.current = strip.start;
    if (el && strip.start !== prev) {
      const delta = (prev - strip.start) * pitchOf(el);
      el.scrollLeft += delta;
      const g = glideRef.current;
      if (g.active) {
        g.y += delta;
        g.target += delta;
      }
      const w = wheelRef.current;
      if (w.frame) {
        w.y += delta;
        w.target += delta;
      }
    }
  }, [strip.start]);

  // Any live index change glides the strip on a damped spring so the new current
  // card travels to the left edge; the window re-anchors only once it settles.
  useLayoutEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    if (index === stripIndex) return;
    const at = index;
    // Make sure the target card is rendered before gliding to it.
    setWin((w) => (w.end > at ? w : { ...w, end: at + 1 + OVERSCAN }));
    const max = Math.max(0, el.scrollWidth - el.clientWidth);
    const target = Math.min(Math.max(0, (at - strip.start) * pitchOf(el)), max);
    if (still()) {
      setStripIndex(at);
      return;
    }
    const m = glideRef.current;
    m.at = at;
    m.active = true;
    if (!m.frame) {
      m.y = el.scrollLeft;
      m.v = 0;
    }
    m.target = target;
    const run = () => {
      if (m.frame) return;
      let last = performance.now();
      const tick = (now: number) => {
        const dt = Math.max(0, Math.min((now - last) / 1000, 1 / 30));
        last = now;
        // Softer than the pill spring: a multi-card glide reads calmer.
        springStep(m, dt, 140, 18);
        const cur = rowRef.current;
        if (cur) cur.scrollLeft = m.y;
        if (springSettled(m)) {
          m.active = false;
          m.frame = 0;
          setStripIndex(m.at);
          return;
        }
        m.frame = requestAnimationFrame(tick);
      };
      m.frame = requestAnimationFrame(tick);
    };
    run();
  }, [index, stripIndex]);

  // Pin the current card at the left edge whenever the window re-anchors (mount,
  // glide settle) and restore the history boundary. Runs before paint.
  useLayoutEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    setWin((w) => {
      const target = Math.max(0, stripIndex - HISTORY);
      return w.start > target ? { ...w, start: target } : w;
    });
    const max = Math.max(0, el.scrollWidth - el.clientWidth);
    el.scrollLeft = Math.min((stripIndex - strip.start) * pitchOf(el), max);
  }, [stripIndex]);

  // Mouse wheel scrolls the strip with spring momentum, and scrolling near the
  // rendered window's edges loads more tracks (both directions) while trimming
  // far off-screen cards so the interface stays light.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const motion = wheelRef.current;
    const acc = { v: 0 };

    const onScrollExtend = () => {
      const el = rowRef.current;
      if (!el || glideRef.current.active) return;
      const pitch = pitchOf(el);
      const view = el.clientWidth / pitch;
      const first = el.scrollLeft / pitch;
      const last = first + view;
      // The whole queue is rendered and the strip approaches its end: ask for more.
      const w = winRef.current;
      if (w.end >= queueLenRef.current && last > w.end - w.start - 6) maybeRefill();
      setWin((w2) => {
        let { start, end } = w2;
        const qLen = queueLenRef.current;
        const anchor = stripIndexRef.current;
        const count = end - start;
        let changed = false;
        // more tracks load as the strip approaches its rendered end
        if (last > count - 10 && end < qLen) {
          end = Math.min(qLen, end + 24);
          changed = true;
        }
        // the played history loads back on demand
        if (first < 10 && start > 0) {
          start = Math.max(0, start - 24);
          changed = true;
        }
        // keep the DOM light: drop whichever side is far off-screen
        if (end - start > 96) {
          if (first > 36) {
            const drop = Math.floor(first) - 12;
            if (drop > 0) {
              start += drop;
              changed = true;
            }
          } else if (last < count - 36) {
            const cut = Math.max(anchor + 1, Math.ceil(last) + 10);
            if (cut < end) {
              end = cut;
              changed = true;
            }
          }
        }
        return changed ? { start, end } : w2;
      });
    };

    const onWheel = (e: WheelEvent) => {
      const el = rowRef.current;
      if (!el) return;
      // A track change is gliding the strip; let it finish before the wheel takes over.
      if (glideRef.current.active) return;
      // Trackpads send many small deltas; a mouse notch sends ~100. Accumulate
      // them so one wheel step always lands on a whole track, never between two.
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (!delta) return;
      e.preventDefault();
      acc.v += delta;
      if (Math.abs(acc.v) < 60) return;
      const dir = Math.sign(acc.v);
      acc.v = 0;
      const pitch = pitchOf(el);
      if (pitch <= 0) return;
      const max = Math.max(0, el.scrollWidth - el.clientWidth);
      const limit = Math.max(0, Math.floor(max / pitch) * pitch);
      const base = motion.frame ? motion.target : Math.round(el.scrollLeft / pitch) * pitch;
      const next = Math.max(0, Math.min(base + dir * pitch, limit));
      if (next === base) return;
      if (!motion.frame) {
        motion.y = el.scrollLeft;
        motion.target = el.scrollLeft;
        motion.v = 0;
      }
      motion.target = next;
      if (still()) {
        motion.y = next;
        motion.v = 0;
        el.scrollLeft = next;
        return;
      }
      if (motion.frame) return;
      let lastT = performance.now();
      const tick = (now: number) => {
        const dt = Math.max(0, Math.min((now - lastT) / 1000, 1 / 30));
        lastT = now;
        springStep(motion, dt);
        const cur = rowRef.current;
        if (cur) cur.scrollLeft = motion.y;
        if (springSettled(motion)) {
          motion.y = motion.target;
          motion.v = 0;
          if (cur) cur.scrollLeft = motion.y;
          motion.frame = 0;
          return;
        }
        motion.frame = requestAnimationFrame(tick);
      };
      motion.frame = requestAnimationFrame(tick);
    };

    host.addEventListener("wheel", onWheel, { passive: false });
    host.addEventListener("scroll", onScrollExtend, true);
    return () => {
      host.removeEventListener("wheel", onWheel);
      host.removeEventListener("scroll", onScrollExtend, true);
      if (motion.frame) cancelAnimationFrame(motion.frame);
      motion.frame = 0;
    };
  }, []);

  // Clicking a card plays it; the glide is driven by the index watcher above.
  // The current card opens the full player instead.
  const onCard = (at: number) => {
    if (at === index) {
      go({ name: "now" });
      return;
    }
    playFrom(usePlayer.getState().queue, at, "Моя волна");
  };

  // Drop a running glide/wheel spring when the view unmounts.
  useEffect(() => {
    return () => {
      const m = glideRef.current;
      if (m.frame) cancelAnimationFrame(m.frame);
      m.frame = 0;
      m.active = false;
      const w = wheelRef.current;
      if (w.frame) cancelAnimationFrame(w.frame);
      w.frame = 0;
    };
  }, []);

  const start = async () => {
    const yandexIds = await fetchYandexWave(undefined, 2);
    if (yandexIds === null) {
      // Yandex unreachable: fall back to the local radio.
      if (!playable) {
        showToast("Сначала добавьте плейлист с YouTube или VK");
        return;
      }
      playFrom(buildWave(), 0, "Моя волна");
      return;
    }
    if (!yandexIds.length) {
      showToast("Яндекс пока не даёт новых треков — попробуйте через минуту");
      return;
    }
    playFrom(yandexIds, 0, "Моя волна");
  };

  return (
    <div className="view__inner">
      <section className={`wave-stage${info ? "" : " wave-stage--idle"}`}>
        {info && (
          <div className="wave-ambient" ref={ambientRef} aria-hidden>
            <Cover seed={shownId ?? "wave-idle"} thumb={largeThumb(info.thumb)} palette="ember" composition="field" />
          </div>
        )}
        <div className="wave-scrim" aria-hidden />

        <header className="wave-head">
          <div className="wave-char">
            <span className="wave-char__label">Характер</span>
            <Segmented<string>
              value={waveDiversity}
              onChange={(waveDiversity) => setSettings({ waveDiversity })}
              options={[
                { value: "default", label: "Все" },
                { value: "discover", label: "Редкие" },
                { value: "favorite", label: "Любимые" },
                { value: "popular", label: "Популярные" },
              ]}
            />
          </div>
        </header>

        <div className="wave-main">
          <div className="wave-hero">
            <div className="wave-art-slot" key={shownKey}>
              <button
                ref={artRef}
                className="wave-art"
                aria-label={info ? "Открыть проигрыватель" : "Включить волну"}
                onClick={() => (info ? go({ name: "now" }) : start())}
              >
                <Cover
                  seed={shownId ?? "wave-idle"}
                  thumb={largeThumb(info?.thumb)}
                  palette="ember"
                  composition="field"
                />
                {!info && (
                  <span className="wave-art__cta">
                    <Play fill="currentColor" />
                  </span>
                )}
              </button>
            </div>

            <div className="wave-eyebrow">{info ? "Сейчас в волне" : "Рекомендации из Яндекс Музыки"}</div>
            <h1 key={`${shownKey}:title`} className="wave-title" title={info?.title}>
              {info ? info.title : "Моя волна"}
            </h1>
            <div key={`${shownKey}:artist`} className="wave-artist">
              {info ? info.artist : "Новые треки под ваш вкус — из Яндекс Музыки"}
            </div>

          </div>

          <aside className="wave-lyrics glass">
            <div className="wave-lyrics__head">
              <span>Текст песни</span>
              {info && <span className="wave-lyrics__sub">{info.artist}</span>}
            </div>
            {info ? (
              <Lyrics
                key={shownId ?? "none"}
                artist={info.artist}
                title={info.title}
                album={info.albumTitle}
                duration={currentDuration || info.duration}
              />
            ) : (
              <div className="wave-lyrics__empty">
                Включите волну — справа появятся строки текущего трека с подсветкой по ходу пения.
              </div>
            )}
          </aside>
        </div>

        <div className="wave-queue" ref={hostRef}>
          <div className="wave-queue__head">
            <h2 className="wave-queue__title">Дальше в волне</h2>
            <span className="wave-queue__sub">
              {ahead > 0 ? `${ahead} ${pluralRu(ahead, "трек", "трека", "треков")}` : "пока пусто"}
            </span>
          </div>
          {strip.items.length ? (
            <div className="wave-queue__row" ref={rowRef}>
              {strip.items.map((t) => {
                const current = t.at === index;
                return (
                  <button
                    key={t.id}
                    className={`wave-card glass${current ? " is-current" : ""}`}
                    aria-current={current ? "true" : undefined}
                    onClick={() => onCard(t.at)}
                  >
                    <span className="wave-card__art">
                      <Cover seed={t.id} thumb={mediumThumb(t.info.thumb)} detail={false} />
                      {current && playing && (
                        <span className="wave-card__eq" aria-hidden>
                          <i />
                          <i />
                          <i />
                        </span>
                      )}
                    </span>
                    <span className="wave-card__title">{t.info.title}</span>
                    <span className="wave-card__by">{t.info.artist}</span>
                  </button>
                );
              })}
              <span className="wave-card--spacer" aria-hidden />
            </div>
          ) : (
            <div className="wave-queue__empty">
              {hasQueue ? "Волна собирает следующие треки…" : "Включите волну, чтобы увидеть, что будет дальше"}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}