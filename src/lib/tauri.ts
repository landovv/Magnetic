import { invoke } from "@tauri-apps/api/core";

export const inTauri =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in (window as unknown as Record<string, unknown>);

export type AppInfo = { version: string; platform: string; arch: string; data_dir: string };
export type LocalTrack = {
  path: string;
  file_name: string;
  title: string;
  extension: string;
  size: number;
};

export type YoutubeTrack = {
  id: string;
  title: string;
  uploader: string;
  duration: number;
  thumb: string;
};

export type YoutubePlaylist = {
  id: string;
  title: string;
  uploader: string;
  tracks: YoutubeTrack[];
};

export type VkTrack = {
  id: number;
  owner_id: number;
  title: string;
  artist: string;
  duration: number;
  /** album art url, when VK provides one */
  thumb?: string;
};

export type VkPlaylist = {
  id: string;
  title: string;
  owner: string;
  tracks: VkTrack[];
  /** playlist cover url, when VK provides one */
  cover?: string;
};

export type YandexTrack = {
  id: string;
  title: string;
  artist: string;
  duration: number;
  /** album id, used to resolve the stream url */
  albumId?: string;
  /** legacy snake_case saved by older builds; keeps old playlists playable */
  album_id?: string;
  /** track cover url, when Yandex provides one */
  thumb?: string;
};

export type YandexPlaylist = {
  id: string;
  title: string;
  owner: string;
  /** the original playlist url: tracks are downloaded from it by position */
  url: string;
  tracks: YandexTrack[];
};

export type SpotifyTrack = {
  id: string;
  title: string;
  artist: string;
  album?: string;
  duration: number;
  thumb?: string;
};

export type SpotifyPlaylist = {
  id: string;
  title: string;
  owner: string;
  cover?: string;
  tracks: SpotifyTrack[];
};

export type SoundCloudTrack = {
  id: string | number;
  title: string;
  artist: string;
  duration: number;
  thumb?: string;
};

export type SoundCloudPlaylist = {
  id: string;
  title: string;
  owner: string;
  cover?: string;
  tracks: SoundCloudTrack[];
};

/** Searches the whole Yandex catalogue, not just the imported playlists. */
export const yandexSearch = (query: string) =>
  invoke<YandexTrack[]>("yandex_search", { query });
/** Searches the whole VK audio catalogue with the saved token. */
export const vkSearch = (query: string, token: string, userAgent?: string) =>
  invoke<VkTrack[]>("vk_search", { query, token, userAgent: userAgent || null });
/** Searches the whole SoundCloud catalogue (no sign-in needed). */
export const soundcloudSearch = (query: string) =>
  invoke<SoundCloudTrack[]>("soundcloud_search", { query });
/** My Wave from Yandex; `seed` turns it into a radio around one track. */
export const yandexWave = (seed?: string, diversity?: string, batches?: number, exclude?: string[]) =>
  invoke<YandexTrack[]>("yandex_wave", {
    seed: seed || null,
    diversity: diversity || null,
    batches: batches ?? null,
    exclude: exclude ?? [],
  });

/** Invoke a Rust command, or resolve to null when running in a plain browser. */
async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T | null> {
  if (!inTauri) return null;
  try {
    return await invoke<T>(cmd, args);
  } catch (error) {
    console.warn(`[volna] command ${cmd} failed`, error);
    return null;
  }
}

export const appInfo = () => call<AppInfo>("app_info");
export const scanMusicFolder = (path: string) => call<LocalTrack[]>("scan_music_folder", { path });
export const loadState = () => call<unknown>("load_state");
export const saveState = (state: unknown) => call<void>("save_state", { state });
/** Throws with the backend message on failure, so the UI can show it. */
export const resolveYoutubePlaylist = (url: string) =>
  invoke<YoutubePlaylist>("resolve_youtube_playlist", { url });
export const loadYoutubeAudio = (videoId: string, cookies?: string, limitMb?: number) =>
  invoke<string>("youtube_audio", { videoId, cookies: cookies || null, limitMb: limitMb ?? null });
/** Resolves a YouTube track to a loopback stream url (no download). Throws on failure. */
export const streamYoutube = (videoId: string, cookies?: string) =>
  invoke<string>("stream_youtube", { videoId, cookies: cookies || null });
/** Opens a YouTube sign-in window; resolves with the saved cookies.txt path. */
export const youtubeLogin = () => invoke<string>("youtube_login");
export const youtubeLogout = () => invoke<void>("youtube_logout");
/** Picks up every playlist of the signed-in YouTube account. Throws on failure. */
export const youtubeMyPlaylists = (cookies?: string) =>
  invoke<YoutubePlaylist[]>("youtube_my_playlists", { cookies: cookies || null });

export type CacheInfo = { bytes: number; count: number; limit_bytes: number };
/** Total size of the downloaded-track cache, in bytes. */
export const cacheInfo = (limitMb: number) => invoke<CacheInfo>("cache_info", { limitMb });
/** Deletes every downloaded track. */
export const clearCache = () => invoke<CacheInfo>("clear_cache");

export type TrackLyrics = { text: string; synced: boolean };
/** Looks up the lyrics for a track. Throws when nothing is found. */
export const trackLyrics = (
  artist: string,
  title: string,
  album?: string,
  duration?: number,
  force?: boolean,
) =>
  invoke<TrackLyrics>("track_lyrics", {
    artist,
    title,
    album: album || null,
    duration: duration ?? 0,
    force: force ?? false,
  });

export type DiscordPresence = {
  title: string;
  artist: string;
  album?: string | null;
  cover?: string | null;
  position: number;
  duration: number;
  playing: boolean;
};
export type DiscordStatus = { connected: boolean; error: string | null };
/** Publishes or clears the Discord activity. */
export const setDiscordPresence = (appId: string, presence: DiscordPresence | null) =>
  invoke<DiscordStatus>("discord_presence", { appId, presence });

/** Reads a VK music playlist with the pasted access token. Throws on failure. */
export const resolveVkPlaylist = (link: string, token: string, userAgent?: string) =>
  invoke<VkPlaylist>("resolve_vk_playlist", { link, token, userAgent: userAgent || null });
/** Resolves and caches one authorized VK track. Throws on failure. */
export const loadVkAudio = (
  ownerId: number,
  audioId: number,
  token: string,
  userAgent?: string,
  limitMb?: number,
) =>
  invoke<string>("vk_audio", {
    ownerId,
    audioId,
    token,
    userAgent: userAgent || null,
    limitMb: limitMb ?? null,
  });
/** Resolves a VK track to a loopback stream url (no download). Throws on failure. */
export const streamVk = (ownerId: number, audioId: number, token: string, userAgent?: string) =>
  invoke<string>("stream_vk", { ownerId, audioId, token, userAgent: userAgent || null });

/** Opens a VK sign-in window; resolves with the OAuth access token. Throws on failure. */
export const vkLogin = () => invoke<string>("vk_login");
/** Picks up every playlist of the signed-in VK account. Throws on failure. */
export const vkMyPlaylists = (token: string, userAgent?: string) =>
  invoke<VkPlaylist[]>("vk_my_playlists", { token, userAgent: userAgent || null });

/** Reads a Yandex Music playlist with the saved sign-in cookies. Throws on failure. */
export const resolveYandexPlaylist = (url: string, cookies?: string) =>
  invoke<YandexPlaylist>("resolve_yandex_playlist", { url, cookies: cookies || null });
/** Downloads one Yandex track (album/track pair) into the cache. */
export const loadYandexAudio = (
  albumId: string,
  trackId: string,
  cookies?: string,
  limitMb?: number,
) =>
  invoke<string>("yandex_audio", {
    albumId,
    trackId,
    cookies: cookies || null,
    limitMb: limitMb ?? null,
  });
/** Resolves a Yandex track to a loopback stream url (no download). Throws on failure. */
export const streamYandex = (albumId: string, trackId: string) =>
  invoke<string>("stream_yandex", { albumId, trackId });
/** Opens a Yandex sign-in window; resolves with the saved cookies.txt path. */
export const yandexLogin = () => invoke<string>("yandex_login");
export const yandexLogout = () => invoke<void>("yandex_logout");
/** Picks up every playlist of the signed-in user. Throws on failure. */
export const yandexMyPlaylists = (cookies: string) =>
  invoke<YandexPlaylist[]>("yandex_my_playlists", { cookies });

/** Opens a Spotify sign-in window; resolves with the access token. */
export const spotifyLogin = () => invoke<string>("spotify_login");
/** Forgets the saved Spotify sign-in. */
export const spotifyLogout = () => invoke<void>("spotify_logout");
/** Picks up every playlist of the signed-in Spotify account. Throws on failure. */
export const spotifyMyPlaylists = (token: string) =>
  invoke<SpotifyPlaylist[]>("spotify_my_playlists", { token });

/** Opens a SoundCloud sign-in window; resolves with the access token. */
export const soundcloudLogin = () => invoke<string>("soundcloud_login");
/** Forgets the saved SoundCloud sign-in. */
export const soundcloudLogout = () => invoke<void>("soundcloud_logout");
/** Picks up every playlist of the signed-in SoundCloud account. Throws on failure. */
export const soundcloudMyPlaylists = (token: string) =>
  invoke<SoundCloudPlaylist[]>("soundcloud_my_playlists", { token });
/** Resolves a SoundCloud track to a direct stream url. Throws on failure. */
export const streamSoundcloud = (trackId: string) =>
  invoke<string>("soundcloud_stream", { trackId });
