import { getPlayInfo, registerCached, type PlayInfo } from "../data/registry";
import {
  listSharedPlaylists,
  publishSharedPlaylists,
  type SharedPlaylistInput,
  type SharedTrack,
} from "./api";
import { useLibrary, LIKED_PLAYLIST_ID } from "../store/library";
import { useSocial, type SharedPlaylistView } from "../store/social";

type LocalPlaylist = { id: string; title: string; trackIds: string[] };

/** Every playlist the listener owns, flattened to {id, title, trackIds}. */
function ownPlaylists(): LocalPlaylist[] {
  const lib = useLibrary.getState();
  const out: LocalPlaylist[] = [];
  if (lib.liked.length) out.push({ id: LIKED_PLAYLIST_ID, title: "Мне нравится", trackIds: lib.liked });
  for (const p of lib.userPlaylists) out.push({ id: p.id, title: p.title, trackIds: p.trackIds });
  for (const p of lib.youtubePlaylists)
    out.push({ id: p.id, title: p.title, trackIds: p.tracks.map((t) => `yt:${t.id}`) });
  for (const p of lib.vkPlaylists)
    out.push({ id: p.id, title: p.title, trackIds: p.tracks.map((t) => `vk:${t.owner_id}_${t.id}`) });
  for (const p of lib.yandexPlaylists)
    out.push({ id: p.id, title: p.title, trackIds: p.tracks.map((t) => `ya:${t.id}`) });
  for (const p of lib.spotifyPlaylists)
    out.push({ id: p.id, title: p.title, trackIds: p.tracks.map((t) => `sp:${t.id}`) });
  for (const p of lib.soundcloudPlaylists)
    out.push({ id: p.id, title: p.title, trackIds: p.tracks.map((t) => `sc:${t.id}`) });
  return out;
}

/** Registry entry → shareable snapshot (drops the session-bound stream src). */
function toSharedTrack(info: PlayInfo): SharedTrack {
  return {
    id: info.id,
    title: info.title,
    artist: info.artist,
    duration: info.duration,
    albumTitle: info.albumTitle,
    thumb: info.thumb,
    ytId: info.ytId,
    vkId: info.vkId,
    ya: info.ya,
    spotifyId: info.spotifyId,
    soundcloudId: info.soundcloudId,
  };
}

/** The playlists the listener marked public, shaped for publishing. */
export function publicPlaylistsPayload(): SharedPlaylistInput[] {
  const pub = useLibrary.getState().publicPlaylists;
  const result: SharedPlaylistInput[] = [];
  for (const pl of ownPlaylists()) {
    if (!pub[pl.id]) continue;
    const tracks: SharedTrack[] = [];
    for (const id of pl.trackIds) {
      // Local files are machine-bound: never leak their paths to the server.
      if (id.startsWith("local:")) continue;
      const info = getPlayInfo(id);
      if (info) tracks.push(toSharedTrack(info));
    }
    result.push({ title: pl.title, tracks });
  }
  return result;
}

/** Pushes the current public set to the server (replaces it wholesale). */
export async function syncPublicPlaylists(): Promise<void> {
  await publishSharedPlaylists(publicPlaylistsPayload());
}

/** Loads a profile's public playlists: registers their tracks so they play,
 *  caches them in the social store for navigation, and returns the views. */
export async function loadSharedPlaylists(
  ownerId: string,
  ownerUsername: string,
): Promise<SharedPlaylistView[]> {
  const rows = await listSharedPlaylists(ownerId);
  const views: SharedPlaylistView[] = [];
  const infos: PlayInfo[] = [];
  for (const row of rows) {
    const tracks = row.payload?.tracks ?? [];
    const trackIds: string[] = [];
    for (const track of tracks) {
      if (!track?.id) continue;
      trackIds.push(track.id);
      infos.push({ ...track, src: "" });
    }
    views.push({
      id: row.id,
      title: row.payload?.title?.trim() || "Плейлист",
      owner: ownerUsername,
      trackIds,
    });
  }
  registerCached(infos);
  useSocial.getState().put(views);
  return views;
}