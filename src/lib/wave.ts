import { useLibrary } from "../store/library";

/** Every real track id the app knows about: imported playlists and local files. */
export function realTrackIds(): string[] {
  const lib = useLibrary.getState();
  return [
    ...lib.importedTracks.map((file) => `local:${file.path}`),
    ...lib.userPlaylists.flatMap((playlist) => playlist.trackIds),
    ...lib.youtubePlaylists.flatMap((playlist) => playlist.tracks.map((track) => `yt:${track.id}`)),
    ...lib.vkPlaylists.flatMap((playlist) => playlist.tracks.map((track) => `vk:${track.owner_id}_${track.id}`)),
    ...lib.yandexPlaylists.flatMap((playlist) => playlist.tracks.map((track) => `ya:${track.id}`)),
  ];
}

/** A shuffled run through every real track the app knows about. */
export function buildWave(): string[] {
  return shuffleIds(realTrackIds());
}

export function shuffleIds(ids: string[]): string[] {
  const out = [...ids];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}