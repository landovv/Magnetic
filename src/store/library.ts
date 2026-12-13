import { create } from "zustand";
import type {
  LocalTrack,
  SpotifyPlaylist,
  SoundCloudPlaylist,
  VkPlaylist,
  YandexPlaylist,
  YoutubePlaylist,
} from "../lib/tauri";

export type UserPlaylist = { id: string; title: string; trackIds: string[] };

/** Reserved id of the pinned "liked" playlist. It is not stored: its tracks are
 *  always the live `liked` list, so hearts stay in sync across every view. */
export const LIKED_PLAYLIST_ID = "liked";

/** Применяет пользовательское название к плейлисту, если оно задано. */
function withTitle<T extends { id: string; title: string }>(playlist: T, titles: Record<string, string>): T {
  const custom = titles[playlist.id];
  return custom && custom !== playlist.title ? { ...playlist, title: custom } : playlist;
}

type LibraryState = {
  liked: string[];
  recentTracks: string[];
  userPlaylists: UserPlaylist[];
  youtubePlaylists: YoutubePlaylist[];
  vkPlaylists: VkPlaylist[];
  yandexPlaylists: YandexPlaylist[];
  spotifyPlaylists: SpotifyPlaylist[];
  soundcloudPlaylists: SoundCloudPlaylist[];
  /** Пользовательские названия плейлистов (id → название). Нужны, чтобы
   *  переименование переживало и перезапуск, и обновление данных с сервиса. */
  playlistTitles: Record<string, string>;
  /** Плейлисты, открытые для других пользователей (id → true). Скрытых здесь нет. */
  publicPlaylists: Record<string, boolean>;
  importedFolder: string | null;
  importedTracks: LocalTrack[];
  toggleLike: (id: string) => void;
  pushRecentTrack: (id: string) => void;
  createPlaylist: (title: string, trackIds?: string[]) => string;
  renamePlaylist: (playlistId: string, title: string) => void;
  setPlaylistPublic: (playlistId: string, isPublic: boolean) => void;
  addToPlaylist: (playlistId: string, trackId: string) => void;
  removeFromPlaylist: (playlistId: string, trackId: string) => void;
  addYoutubePlaylist: (playlist: YoutubePlaylist) => void;
  removeYoutubePlaylist: (playlistId: string) => void;
  addVkPlaylist: (playlist: VkPlaylist) => void;
  removeVkPlaylist: (playlistId: string) => void;
  addYandexPlaylist: (playlist: YandexPlaylist) => void;
  removeYandexPlaylist: (playlistId: string) => void;
  addSpotifyPlaylist: (playlist: SpotifyPlaylist) => void;
  removeSpotifyPlaylist: (playlistId: string) => void;
  addSoundcloudPlaylist: (playlist: SoundCloudPlaylist) => void;
  removeSoundcloudPlaylist: (playlistId: string) => void;
  setImported: (folder: string | null, tracks: LocalTrack[]) => void;
  hydrate: (
    patch: Partial<
      Pick<
        LibraryState,
        | "liked"
        | "recentTracks"
        | "userPlaylists"
        | "youtubePlaylists"
        | "vkPlaylists"
        | "yandexPlaylists"
        | "spotifyPlaylists"
        | "soundcloudPlaylists"
        | "playlistTitles"
        | "publicPlaylists"
      >
    >,
  ) => void;
};

export const useLibrary = create<LibraryState>((set, get) => ({
  liked: [],
  recentTracks: [],
  userPlaylists: [],
  youtubePlaylists: [],
  vkPlaylists: [],
  yandexPlaylists: [],
  spotifyPlaylists: [],
  soundcloudPlaylists: [],
  playlistTitles: {},
  publicPlaylists: {},
  importedFolder: null,
  importedTracks: [],

  toggleLike: (id) => {
    const liked = get().liked;
    set({ liked: liked.includes(id) ? liked.filter((x) => x !== id) : [id, ...liked] });
  },

  pushRecentTrack: (id) => {
    const recent = [id, ...get().recentTracks.filter((x) => x !== id)].slice(0, 24);
    set({ recentTracks: recent });
  },

  createPlaylist: (title, trackIds = []) => {
    const id = `up${Date.now().toString(36)}`;
    set({ userPlaylists: [{ id, title, trackIds }, ...get().userPlaylists] });
    return id;
  },

  renamePlaylist: (playlistId, title) => {
    const clean = title.trim();
    if (!clean) return;
    const playlistTitles = { ...get().playlistTitles, [playlistId]: clean };
    const rename = <T extends { id: string; title: string }>(list: T[]): T[] =>
      list.map((p) => (p.id === playlistId ? { ...p, title: clean } : p));
    set({
      playlistTitles,
      userPlaylists: rename(get().userPlaylists),
      youtubePlaylists: rename(get().youtubePlaylists),
      vkPlaylists: rename(get().vkPlaylists),
      yandexPlaylists: rename(get().yandexPlaylists),
      spotifyPlaylists: rename(get().spotifyPlaylists),
      soundcloudPlaylists: rename(get().soundcloudPlaylists),
    });
  },

  setPlaylistPublic: (playlistId, isPublic) => {
    const next = { ...get().publicPlaylists };
    if (isPublic) next[playlistId] = true;
    else delete next[playlistId];
    set({ publicPlaylists: next });
  },

  addToPlaylist: (playlistId, trackId) => {
    set({
      userPlaylists: get().userPlaylists.map((p) =>
        p.id === playlistId && !p.trackIds.includes(trackId)
          ? { ...p, trackIds: [...p.trackIds, trackId] }
          : p,
      ),
    });
  },

  removeFromPlaylist: (playlistId, trackId) => {
    set({
      userPlaylists: get().userPlaylists.map((p) =>
        p.id === playlistId ? { ...p, trackIds: p.trackIds.filter((t) => t !== trackId) } : p,
      ),
    });
  },

  setImported: (folder, tracks) => set({ importedFolder: folder, importedTracks: tracks }),

  addYoutubePlaylist: (playlist) => {
    const existing = get().youtubePlaylists.filter((p) => p.id !== playlist.id);
    set({ youtubePlaylists: [withTitle(playlist, get().playlistTitles), ...existing] });
  },

  removeYoutubePlaylist: (playlistId) =>
    set({ youtubePlaylists: get().youtubePlaylists.filter((p) => p.id !== playlistId) }),

  addVkPlaylist: (playlist) => {
    const existing = get().vkPlaylists.filter((p) => p.id !== playlist.id);
    set({ vkPlaylists: [withTitle(playlist, get().playlistTitles), ...existing] });
  },

  removeVkPlaylist: (playlistId) =>
    set({ vkPlaylists: get().vkPlaylists.filter((p) => p.id !== playlistId) }),

  addYandexPlaylist: (playlist) => {
    const existing = get().yandexPlaylists.filter((p) => p.id !== playlist.id);
    set({ yandexPlaylists: [withTitle(playlist, get().playlistTitles), ...existing] });
  },

  removeYandexPlaylist: (playlistId) =>
    set({ yandexPlaylists: get().yandexPlaylists.filter((p) => p.id !== playlistId) }),

  addSpotifyPlaylist: (playlist) => {
    const existing = get().spotifyPlaylists.filter((p) => p.id !== playlist.id);
    set({ spotifyPlaylists: [withTitle(playlist, get().playlistTitles), ...existing] });
  },

  removeSpotifyPlaylist: (playlistId) =>
    set({ spotifyPlaylists: get().spotifyPlaylists.filter((p) => p.id !== playlistId) }),

  addSoundcloudPlaylist: (playlist) => {
    const existing = get().soundcloudPlaylists.filter((p) => p.id !== playlist.id);
    set({ soundcloudPlaylists: [withTitle(playlist, get().playlistTitles), ...existing] });
  },

  removeSoundcloudPlaylist: (playlistId) =>
    set({ soundcloudPlaylists: get().soundcloudPlaylists.filter((p) => p.id !== playlistId) }),

  hydrate: (patch) => {
    const clean = Object.fromEntries(
      Object.entries(patch).filter(([, value]) => value !== undefined),
    ) as Partial<LibraryState>;
    // Возвращаем пользовательские названия даже если данные плейлиста
    // пришли с сервиса (обновление могло вернуть исходное имя).
    const titles = clean.playlistTitles ?? get().playlistTitles;
    if (clean.youtubePlaylists) clean.youtubePlaylists = clean.youtubePlaylists.map((p) => withTitle(p, titles));
    if (clean.vkPlaylists) clean.vkPlaylists = clean.vkPlaylists.map((p) => withTitle(p, titles));
    if (clean.yandexPlaylists) clean.yandexPlaylists = clean.yandexPlaylists.map((p) => withTitle(p, titles));
    if (clean.spotifyPlaylists) clean.spotifyPlaylists = clean.spotifyPlaylists.map((p) => withTitle(p, titles));
    if (clean.soundcloudPlaylists) clean.soundcloudPlaylists = clean.soundcloudPlaylists.map((p) => withTitle(p, titles));
    set(clean);
  },
}));