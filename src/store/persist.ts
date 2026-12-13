import { inTauri, loadState, saveState } from "../lib/tauri";
import type { UserPlaylist } from "./library";
import type { PlayInfo } from "../data/registry";
import type { SpotifyPlaylist, SoundCloudPlaylist, VkPlaylist, YandexPlaylist, YoutubePlaylist } from "../lib/tauri";
import type { RepeatMode } from "./player";
import type { Settings } from "./settings";

export type Profile = {
  name: string;
  hue: number;
  avatar?: string;
  username?: string;
  /** short status line shown under the username */
  bio?: string;
  /** first-launch registration completed */
  onboarded?: boolean;
};

export type PersistedState = {
  liked: string[];
  /** метаданные любимых треков, чтобы они не пропадали после перезапуска */
  likedTracks?: PlayInfo[];
  recentTracks: string[];
  /** raw Yandex ids the wave already played, so a relaunch doesn't replay them */
  waveSeen?: string[];
  userPlaylists: UserPlaylist[];
  youtubePlaylists: YoutubePlaylist[];
  vkPlaylists: VkPlaylist[];
  yandexPlaylists: YandexPlaylist[];
  spotifyPlaylists: SpotifyPlaylist[];
  soundcloudPlaylists: SoundCloudPlaylist[];
  /** пользовательские названия плейлистов (id → название) */
  playlistTitles?: Record<string, string>;
  /** плейлисты, открытые для других (id → true) */
  publicPlaylists?: Record<string, boolean>;
  profile?: Profile;
  volume: number;
  muted: boolean;
  repeat: RepeatMode;
  shuffle: boolean;
  settings?: Settings;
};

const KEY = "volna.state.v1";

export async function readPersisted(): Promise<Partial<PersistedState>> {
  try {
    if (inTauri) {
      const data = await loadState();
      return (data as Partial<PersistedState>) ?? {};
    }
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Partial<PersistedState>) : {};
  } catch (error) {
    console.warn("[volna] could not read saved state", error);
    return {};
  }
}

let timer: ReturnType<typeof setTimeout> | undefined;

export function writePersisted(state: PersistedState) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (inTauri) {
      void saveState(state);
    } else {
      try {
        localStorage.setItem(KEY, JSON.stringify(state));
      } catch {
        /* storage full or unavailable */
      }
    }
  }, 400);
}
