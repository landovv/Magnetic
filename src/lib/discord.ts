import { getPlayInfo } from "../data/registry";
import { useDiscord } from "../store/discord";
import { usePlayer } from "../store/player";
import { useSettings } from "../store/settings";
import { inTauri, setDiscordPresence, type DiscordPresence, type DiscordStatus } from "./tauri";
import { DISCORD_APP_ID } from "./discordApp";

const APP_ID = /^\d{17,20}$/;
/** Discord allows a handful of activity updates per 20 seconds. Staying below
 *  that keeps rapid skipping from tripping the rate limit; a trailing update
 *  still publishes whichever track the listener settles on. */
const MIN_GAP = 4200;
const RETRY_DELAY = 10000;

function validAppId(id: string): boolean {
  return APP_ID.test(id.trim());
}

function classify(status: DiscordStatus): { kind: "invalid-id" | "not-running" | "error"; detail: string } {
  const detail = status.error ?? "";
  if (/invalid client id|invalid application/i.test(detail)) return { kind: "invalid-id", detail };
  if (/ipc|pipe|connect|handshake|not connected/i.test(detail)) return { kind: "not-running", detail };
  return { kind: "error", detail };
}

/** Mirrors the player into Discord for as long as the returned cleanup is alive. */
export function startDiscordPresence(): () => void {
  const set = useDiscord.getState().set;
  if (!inTauri) {
    set("off");
    return () => {};
  }

  const appId = DISCORD_APP_ID.trim();
  let disposed = false;
  let lastKey: string | null = null;
  let inFlight = false;
  let pending = false;
  let cooldownUntil = 0;
  let timer: number | undefined;
  let retry: number | undefined;
  let last: { position: number; at: number; playing: boolean } | null = null;

  const schedule = (delay: number) => {
    if (disposed) return;
    if (timer !== undefined) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = undefined;
      sync();
    }, Math.max(0, delay));
  };

  const scheduleRetry = () => {
    if (disposed || retry !== undefined) return;
    retry = window.setTimeout(() => {
      retry = undefined;
      sync(true);
    }, RETRY_DELAY);
  };

  const send = (presence: DiscordPresence | null, key: string, force = false) => {
    if (inFlight) {
      pending = true;
      return;
    }
    const now = performance.now();
    if (!force && now < cooldownUntil) {
      schedule(cooldownUntil - now);
      return;
    }

    lastKey = key;
    last = presence ? { position: presence.position, at: now, playing: presence.playing } : null;
    cooldownUntil = now + MIN_GAP;
    inFlight = true;
    if (key !== "off" && key !== "unconfigured" && useDiscord.getState().kind !== "connected") {
      set("connecting");
    }

    // "off"/"unconfigured" close the pipe, everything else talks to the shared app.
    const targetAppId = key === "off" || key === "unconfigured" ? "" : appId;
    void setDiscordPresence(targetAppId, presence)
      .then((status) => {
        if (disposed) return;
        if (key === "off") {
          set("off");
          return;
        }
        if (key === "unconfigured") {
          set("unconfigured");
          return;
        }
        if (status.connected) {
          set("connected");
          return;
        }
        const { kind, detail } = classify(status);
        set(kind, detail);
        if (kind !== "invalid-id") scheduleRetry();
      })
      .catch((error) => {
        if (disposed) return;
        if (key === "off") set("off");
        else if (key === "unconfigured") set("unconfigured");
        else {
          set("error", String(error));
          scheduleRetry();
        }
      })
      .finally(() => {
        inFlight = false;
        if (!disposed && pending) {
          pending = false;
          sync();
        }
      });
  };

  const sync = (force = false) => {
    if (disposed) return;

    if (!useSettings.getState().discordRpc) {
      if (lastKey !== "off") {
        set("off");
        send(null, "off", true);
      }
      return;
    }

    if (!validAppId(appId)) {
      if (lastKey !== "unconfigured") {
        set("unconfigured");
        send(null, "unconfigured", true);
      }
      return;
    }

    const player = usePlayer.getState();
    const id = player.queue[player.index];
    const info = id ? getPlayInfo(id) : undefined;
    if (!info) {
      if (!force && lastKey === "idle") return;
      send(null, "idle", force);
      return;
    }

    const key = [id, player.playing ? "1" : "0", Math.round(player.duration)].join("|");
    const now = performance.now();
    const projected = last ? last.position + (last.playing ? (now - last.at) / 1000 : 0) : 0;
    const seeked = Boolean(last) && Math.abs(player.position - projected) > 2.5;
    if (!force && lastKey === key && !seeked) return;

    const presence: DiscordPresence = {
      title: info.title,
      artist: info.artist,
      album: info.albumTitle ?? null,
      cover: info.thumb ?? null,
      position: player.position,
      duration: player.duration,
      playing: player.playing,
    };
    send(presence, key, force);
  };

  const unsubSettings = useSettings.subscribe(() => sync());
  const unsubPlayer = usePlayer.subscribe(() => sync());
  sync();

  return () => {
    disposed = true;
    if (timer !== undefined) window.clearTimeout(timer);
    if (retry !== undefined) window.clearTimeout(retry);
    unsubSettings();
    unsubPlayer();
    if (lastKey !== "off" && lastKey !== null) {
      void setDiscordPresence("", null).catch(() => undefined);
    }
    useDiscord.getState().set("off");
  };
}
