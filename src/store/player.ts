import { create } from "zustand";
import { engine } from "../audio/engine";
import { getPlayInfo, setPlaySrc, type PlayInfo } from "../data/registry";
import {
  inTauri,
  streamVk,
  streamYandex,
  streamYoutube,
  streamSoundcloud,
} from "../lib/tauri";
import { useToast } from "./toast";
import { useSettings } from "./settings";

export type RepeatMode = "off" | "all" | "one";

type PlayerState = {
  queue: string[];
  index: number;
  contextLabel: string;
  playing: boolean;
  /** true while a YouTube track is being fetched, so the UI can show progress */
  buffering: boolean;
  position: number;
  duration: number;
  volume: number;
  muted: boolean;
  repeat: RepeatMode;
  shuffle: boolean;
  playFrom: (ids: string[], startIndex: number, label?: string) => void;
  playTrack: (id: string, contextIds?: string[], label?: string) => void;
  toggle: () => void;
  resume: () => void;
  pause: () => void;
  next: (auto?: boolean) => void;
  prev: () => void;
  seek: (seconds: number) => void;
  seekFraction: (fraction: number) => void;
  setVolume: (value: number) => void;
  toggleMute: () => void;
  cycleRepeat: () => void;
  toggleShuffle: () => void;
  setPosition: (seconds: number) => void;
  enqueue: (id: string, next?: boolean) => void;
  /** Appends tracks to the end of the current queue (used by the endless wave). */
  appendToQueue: (ids: string[]) => void;
  hydrate: (patch: Partial<Pick<PlayerState, "volume" | "muted" | "repeat" | "shuffle">>) => void;
};

let raf = 0;

function loop() {
  cancelAnimationFrame(raf);
  let last = 0;
  const frame = (t: number) => {
    const state = usePlayer.getState();
    if (!state.playing) return;
    if (t - last > 110) {
      last = t;
      const pos = engine.currentTime;
      if (Number.isFinite(pos) && Math.abs(pos - state.position) > 0.1) state.setPosition(pos);
    }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
}

/** In-flight stream resolutions, keyed by source+id, so the same track is
 *  resolved once even if the user skips back and forth or we prefetch it. */
const streams = new Map<string, Promise<string>>();

function remoteKey(info: PlayInfo): string | null {
  if (info.ytId) return `yt:${info.ytId}`;
  if (info.vkId) return `vk:${info.vkId}`;
  if (info.ya) return `ya:${info.ya.trackId}`;
  if (info.soundcloudId) return `sc:${info.soundcloudId}`;
  return null;
}

/** True when the src points at our loopback streaming server, not a saved file. */
function isStreamSrc(src: string): boolean {
  return src.startsWith("http://127.0.0.1:");
}

/** Asks the backend for a loopback stream url. Throws whenever the source can't
 *  be streamed, so the caller can surface the reason to the listener. */
async function streamRemote(info: PlayInfo): Promise<string | null> {
  if (!inTauri) return null;
  const settings = useSettings.getState();
  if (info.ytId) return await streamYoutube(info.ytId, settings.ytCookies || undefined);
  if (info.vkId) {
    const [owner, audio] = info.vkId.split("_");
    return await streamVk(
      Number(owner),
      Number(audio),
      settings.vkToken,
      settings.vkUserAgent || undefined,
    );
  }
  if (info.ya) return await streamYandex(info.ya.albumId ?? "", info.ya.trackId);
  if (info.soundcloudId) return await streamSoundcloud(info.soundcloudId);
  return null;
}

/** Resolves a playable loopback stream url for a remote track. Nothing is
 *  downloaded: the stream is the only source. */
function fetchRemote(id: string, info: PlayInfo): Promise<string> {
  const key = remoteKey(info);
  if (!key) return Promise.resolve(info.src);
  let pending = streams.get(key);
  if (!pending) {
    const task = (async () => {
      const stream = await streamRemote(info);
      if (!stream) throw new Error("Не удалось получить поток трека.");
      setPlaySrc(id, stream);
      return stream;
    })().finally(() => streams.delete(key));
    streams.set(key, task);
    pending = task;
  }
  return pending;
}

/** Resolves the stream for a queue item ahead of time without touching playback. */
function prefetch(id: string | undefined) {
  if (!id) return;
  const info = getPlayInfo(id);
  if (!info || info.src) return;
  const key = remoteKey(info);
  if (!key || streams.has(key)) return;
  void fetchRemote(id, info).catch(() => {});
}

/** Bumped on every load; a resolution that lands after the user moved on is dropped. */
let loadToken = 0;

/** Loads a track and starts it, if the user asked for playback. Remote tracks
 *  stream through the loopback proxy; nothing is downloaded. */
async function load(id: string, autoplay: boolean) {
  const info = getPlayInfo(id);
  if (!info) return;
  const token = ++loadToken;
  const state = usePlayer.getState();
  engine.setVolume(state.muted ? 0 : state.volume);

  let src = info.src;
  const remote = Boolean(info.ytId || info.vkId || info.ya || info.soundcloudId);
  if (!src && remote) {
    usePlayer.setState({ buffering: true });
    useToast.getState().show("Буферизация…");
    try {
      src = await fetchRemote(id, info);
    } catch (error) {
      if (token === loadToken) {
        usePlayer.setState({ buffering: false });
        const message =
          typeof error === "string"
            ? error
            : error instanceof Error
              ? error.message
              : String(error ?? "");
        console.error("[volna] load failed", error);
        const detail = message.trim();
        useToast
          .getState()
          .show(
            detail
              ? `Не удалось загрузить трек: ${detail}`
              : "Не удалось загрузить трек. Проверьте подключение или доступ в настройках.",
          );
      }
      return;
    }
    // The user moved on while this was resolving: drop the stale result.
    if (token !== loadToken) return;
    usePlayer.setState({ buffering: false });
  } else {
    usePlayer.setState({ buffering: false });
  }
  if (!src && info.spotifyId) {
    useToast.getState().show("Spotify не отдаёт аудио через API — плейлист сохранён как метаданные.");
    return;
  }
  if (!src) return;

  engine.load(src);
  if (autoplay) {
    engine.play();
    usePlayer.setState({ playing: true });
    loop();
  }

  // Warm the next track so skipping feels instant.
  const current = usePlayer.getState();
  prefetch(current.queue[current.index + 1]);
}

export const usePlayer = create<PlayerState>((set, get) => ({
  queue: [],
  index: 0,
  contextLabel: "",
  playing: false,
  buffering: false,
  position: 0,
  duration: 0,
  volume: 0.8,
  muted: false,
  repeat: "off",
  shuffle: false,

  playFrom: (ids, startIndex, label = "") => {
    if (!ids.length) return;
    const index = Math.max(0, Math.min(startIndex, ids.length - 1));
    set({ queue: ids, index, contextLabel: label, position: 0, duration: 0 });
    void load(ids[index], true);
  },

  playTrack: (id, contextIds, label) => {
    const ids = contextIds && contextIds.length ? contextIds : [id];
    const index = Math.max(0, ids.indexOf(id));
    get().playFrom(ids, index, label);
  },

  toggle: () => {
    const { playing, queue, resume, pause } = get();
    if (!queue.length) return;
    if (playing) pause();
    else resume();
  },

  resume: () => {
    if (!get().queue.length) return;
    const { muted, volume } = get();
    engine.setVolume(muted ? 0 : volume);
    engine.play();
    set({ playing: true });
    loop();
  },

  pause: () => {
    engine.pause();
    set({ playing: false });
    cancelAnimationFrame(raf);
  },

  next: (auto = false) => {
    const { queue, index, shuffle, repeat } = get();
    if (!queue.length) return;
    if (auto && repeat === "one") {
      engine.seek(0);
      engine.play();
      set({ playing: true, position: 0 });
      loop();
      return;
    }
    let nextIndex = index + 1;
    if (shuffle && queue.length > 1) {
      do {
        nextIndex = Math.floor(Math.random() * queue.length);
      } while (nextIndex === index);
    }
    if (nextIndex >= queue.length) {
      if (repeat === "all") nextIndex = 0;
      else {
        engine.pause();
        set({ playing: false, position: 0 });
        return;
      }
    }
    set({ index: nextIndex, position: 0, duration: 0 });
    void load(queue[nextIndex], true);
  },

  prev: () => {
    const { queue, index, position } = get();
    if (!queue.length) return;
    if (position > 3 || index === 0) {
      engine.seek(0);
      set({ position: 0 });
      return;
    }
    const prevIndex = index - 1;
    set({ index: prevIndex, position: 0, duration: 0 });
    void load(queue[prevIndex], true);
  },

  seek: (seconds) => {
    engine.seek(seconds);
    set({ position: Math.max(0, seconds) });
  },

  seekFraction: (fraction) => {
    const duration = get().duration || engine.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;
    const seconds = Math.max(0, Math.min(1, fraction)) * duration;
    engine.seek(seconds);
    set({ position: seconds });
  },

  setVolume: (value) => {
    const volume = Math.max(0, Math.min(1, value));
    engine.setVolume(volume);
    set({ volume, muted: volume === 0 });
  },

  toggleMute: () => {
    const { muted, volume } = get();
    engine.setVolume(muted ? volume : 0);
    set({ muted: !muted });
  },

  cycleRepeat: () => {
    const order: RepeatMode[] = ["off", "all", "one"];
    const repeat = order[(order.indexOf(get().repeat) + 1) % order.length];
    set({ repeat });
  },

  toggleShuffle: () => set({ shuffle: !get().shuffle }),

  setPosition: (position) => set({ position }),

  enqueue: (id, next = false) => {
    const { queue, index } = get();
    const at = next ? index + 1 : queue.length;
    const q = [...queue];
    q.splice(at, 0, id);
    set({ queue: q });
  },

  appendToQueue: (ids) => {
    if (!ids.length) return;
    const { queue, index } = get();
    const known = new Set(queue);
    const fresh = ids.filter((id) => !known.has(id));
    if (!fresh.length) return;
    let next = [...queue, ...fresh];
    // A marathon wave shouldn't grow without bound: once the list gets long,
    // drop the part that has already been played.
    if (next.length > 600 && index > 120) {
      const drop = index - 100;
      next = next.slice(drop);
      set({ queue: next, index: index - drop });
      return;
    }
    set({ queue: next });
  },

  hydrate: (patch) => {
    const clean = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
    set(clean);
  },
}));

engine.on("ended", () => usePlayer.getState().next(true));
engine.on("timeupdate", () => {
  const state = usePlayer.getState();
  if (state.playing) state.setPosition(engine.currentTime);
});
const syncDuration = () => {
  const d = engine.duration;
  if (Number.isFinite(d)) usePlayer.setState({ duration: d });
};
engine.on("durationchange", syncDuration);
engine.on("loadedmetadata", syncDuration);
engine.on("play", () => usePlayer.setState({ playing: true }));

// A stream url that dies mid-playback (upstream throttling, an expired link)
// makes the element error out. There is no download fallback, so tell the
// listener instead of failing silently.
engine.on("error", () => {
  const state = usePlayer.getState();
  const id = state.queue[state.index];
  if (!id) return;
  const info = getPlayInfo(id);
  if (!info || !isStreamSrc(info.src)) return;
  console.warn("[volna] stream failed", id);
  useToast.getState().show("Поток прервался. Запустите трек заново.");
});
