import { convertFileSrc } from "@tauri-apps/api/core";
import {
  inTauri,
  type LocalTrack,
  type SoundCloudPlaylist,
  type SoundCloudTrack,
  type SpotifyPlaylist,
  type VkPlaylist,
  type VkTrack,
  type YandexPlaylist,
  type YandexTrack,
  type YoutubePlaylist,
} from "../lib/tauri";

/** Everything the player needs to render and stream a queue item, whether it is
 *  a file from disk or a track imported from a real playlist. */
export type PlayInfo = {
  id: string;
  title: string;
  artist: string;
  /** the playlist this track belongs to */
  albumTitle?: string;
  src: string;
  duration: number;
  /** YouTube video id, when the track was imported from a playlist */
  ytId?: string;
  /** "owner_id" for a VK track */
  vkId?: string;
  /** Yandex track: album id and track id for the download url */
  ya?: { albumId?: string; trackId: string };
  /** Spotify track id — metadata only (Spotify has no stream via API) */
  spotifyId?: string;
  /** SoundCloud track id — resolved to a stream url at playback */
  soundcloudId?: string;
  /** cover image url, when a real thumbnail is available */
  thumb?: string;
};

const local = new Map<string, PlayInfo>();
const youtube = new Map<string, PlayInfo>();
const vk = new Map<string, PlayInfo>();
const yandex = new Map<string, PlayInfo>();
const spotify = new Map<string, PlayInfo>();
const soundcloud = new Map<string, PlayInfo>();
/** Yandex tracks pulled ad hoc (search, radio): playable, but not part of any
 *  imported playlist, so they live outside the maps that get rebuilt. */
const yandexExtra = new Map<string, PlayInfo>();
/** VK tracks pulled ad hoc (search). */
const vkExtra = new Map<string, PlayInfo>();
/** SoundCloud tracks pulled ad hoc (search). */
const soundcloudExtra = new Map<string, PlayInfo>();
/** Снимки метаданных любимых треков, восстановленные из сохранённого состояния.
 *  Треки из поиска и «Моей волны» живут только в памяти и не переживают
 *  перезапуск, поэтому лайк без такого снимка «терялся» из плейлиста любимых. */
const cached = new Map<string, PlayInfo>();

export function registerLocal(files: LocalTrack[]): void {
  local.clear();
  for (const file of files) {
    const id = `local:${file.path}`;
    local.set(id, {
      id,
      title: file.title || file.file_name,
      artist: "Локальный файл",
      src: inTauri ? convertFileSrc(file.path) : "",
      duration: 0,
    });
  }
}

/** Registers imported YouTube playlists so any view can resolve their tracks. */
export function registerYoutube(playlists: YoutubePlaylist[]): void {
  youtube.clear();
  for (const playlist of playlists) {
    for (const track of playlist.tracks) {
      const id = `yt:${track.id}`;
      youtube.set(id, {
        id,
        title: track.title,
        artist: track.uploader || playlist.uploader || "YouTube",
        albumTitle: playlist.title,
        src: "",
        duration: track.duration,
        ytId: track.id,
        thumb: track.thumb,
      });
    }
  }
}

/** Registers imported VK playlists so any view can resolve their tracks. */
export function registerVk(playlists: VkPlaylist[]): void {
  vk.clear();
  for (const playlist of playlists) {
    for (const track of playlist.tracks) {
      const id = `vk:${track.owner_id}_${track.id}`;
      vk.set(id, {
        id,
        title: track.title,
        artist: track.artist || "VK",
        albumTitle: playlist.title,
        src: "",
        duration: track.duration,
        vkId: `${track.owner_id}_${track.id}`,
        thumb: track.thumb,
      });
    }
  }
}

/** Registers imported Yandex Music playlists so any view can resolve their tracks. */
export function registerYandex(playlists: YandexPlaylist[]): void {
  yandex.clear();
  for (const playlist of playlists) {
    for (const track of playlist.tracks) {
      const id = `ya:${track.id}`;
      yandex.set(id, {
        id,
        title: track.title,
        artist: track.artist || "Яндекс Музыка",
        albumTitle: playlist.title,
        src: "",
        duration: track.duration,
        ya: { albumId: track.albumId ?? track.album_id, trackId: track.id },
        thumb: track.thumb,
      });
    }
  }
}

/** Registers imported Spotify playlists so any view can resolve their tracks. */
export function registerSpotify(playlists: SpotifyPlaylist[]): void {
  spotify.clear();
  for (const playlist of playlists) {
    for (const track of playlist.tracks) {
      const id = `sp:${track.id}`;
      spotify.set(id, {
        id,
        title: track.title,
        artist: track.artist || "Spotify",
        albumTitle: playlist.title,
        src: "",
        duration: track.duration,
        spotifyId: track.id,
        thumb: track.thumb,
      });
    }
  }
}

/** Registers imported SoundCloud playlists so any view can resolve their tracks. */
export function registerSoundCloud(playlists: SoundCloudPlaylist[]): void {
  soundcloud.clear();
  for (const playlist of playlists) {
    for (const track of playlist.tracks) {
      const id = `sc:${track.id}`;
      soundcloud.set(id, {
        id,
        title: track.title,
        artist: track.artist || "SoundCloud",
        albumTitle: playlist.title,
        src: "",
        duration: track.duration,
        soundcloudId: String(track.id),
        thumb: track.thumb,
      });
    }
  }
}

/** Remembers a resolved stream path so a track is only fetched once per session. */
export function setPlaySrc(id: string, src: string): void {
  const entry =
    local.get(id) ??
    youtube.get(id) ??
    vk.get(id) ??
    yandex.get(id) ??
    yandexExtra.get(id) ??
    vkExtra.get(id) ??
    spotify.get(id) ??
    soundcloud.get(id) ??
    soundcloudExtra.get(id) ??
    cached.get(id);
  if (entry) entry.src = src;
}

/** Forgets a resolved src so the track is resolved again; used when a stream
 *  url dies mid-playback and the player has to fall back to downloading. */
export function clearPlaySrc(id: string): void {
  const entry =
    local.get(id) ??
    youtube.get(id) ??
    vk.get(id) ??
    yandex.get(id) ??
    yandexExtra.get(id) ??
    vkExtra.get(id) ??
    spotify.get(id) ??
    soundcloud.get(id) ??
    soundcloudExtra.get(id) ??
    cached.get(id);
  if (entry) entry.src = "";
}

/** Registers Yandex catalogue tracks (search results, My Wave) so they can be
 *  queued and played without importing a playlist. */
export function registerYandexExtra(tracks: YandexTrack[]): void {
  for (const track of tracks) {
    const id = `ya:${track.id}`;
    yandexExtra.set(id, {
      id,
      title: track.title,
      artist: track.artist || "Яндекс Музыка",
      duration: track.duration,
      src: "",
      ya: { albumId: track.albumId ?? track.album_id, trackId: track.id },
      thumb: track.thumb,
    });
  }
}

/** Registers VK catalogue tracks (search results) so they can be queued and
 *  played without importing a playlist. */
export function registerVkExtra(tracks: VkTrack[]): void {
  for (const track of tracks) {
    const id = `vk:${track.owner_id}_${track.id}`;
    vkExtra.set(id, {
      id,
      title: track.title,
      artist: track.artist || "VK",
      duration: track.duration,
      src: "",
      vkId: `${track.owner_id}_${track.id}`,
      thumb: track.thumb,
    });
  }
}

/** Registers SoundCloud catalogue tracks (search results) so they can be queued
 *  and played without importing a playlist. */
export function registerSoundcloudExtra(tracks: SoundCloudTrack[]): void {
  for (const track of tracks) {
    const id = `sc:${track.id}`;
    soundcloudExtra.set(id, {
      id,
      title: track.title,
      artist: track.artist || "SoundCloud",
      duration: track.duration,
      src: "",
      soundcloudId: String(track.id),
      thumb: track.thumb,
    });
  }
}

/** Восстанавливает метаданные треков из сохранённого состояния (любимые и т.п.),
 *  чтобы они снова резолвились в плейлистах после перезапуска. */
export function registerCached(entries: PlayInfo[]): void {
  for (const entry of entries) {
    // Удалённые потоки после перезапуска недействительны — их надо получить заново,
    // поэтому сбрасываем только ссылку на поток, метаданные оставляем.
    const src = entry.id.startsWith("local:") ? entry.src : "";
    cached.set(entry.id, { ...entry, src });
  }
}

/** Собирает снимки метаданных по списку id — для сохранения в состоянии. */
export function snapshotEntries(ids: string[]): PlayInfo[] {
  return ids.map((id) => getPlayInfo(id)).filter((entry): entry is PlayInfo => Boolean(entry));
}

/** True when the id belongs to the listener's own library (not an ad-hoc track). */
export function isLibraryTrack(id: string): boolean {
  return local.has(id) || youtube.has(id) || vk.has(id) || yandex.has(id) || spotify.has(id) || soundcloud.has(id);
}

export function getPlayInfo(id: string): PlayInfo | undefined {
  return (
    local.get(id) ??
    youtube.get(id) ??
    vk.get(id) ??
    yandex.get(id) ??
    yandexExtra.get(id) ??
    vkExtra.get(id) ??
    spotify.get(id) ??
    soundcloud.get(id) ??
    soundcloudExtra.get(id) ??
    cached.get(id)
  );
}

/** Every real track the app currently knows about (imported, ad-hoc or local). */
export function allEntries(): PlayInfo[] {
  return [
    ...local.values(),
    ...youtube.values(),
    ...vk.values(),
    ...yandex.values(),
    ...yandexExtra.values(),
    ...spotify.values(),
    ...soundcloud.values(),
  ];
}