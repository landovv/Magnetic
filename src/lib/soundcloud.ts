import { soundcloudMyPlaylists } from "./tauri";
import { useLibrary } from "../store/library";
import { useSettings } from "../store/settings";

/** Pulls every playlist of the signed-in SoundCloud account into the library and
 *  remembers that the initial sync happened, so deleted playlists stay deleted. */
export async function syncSoundcloudPlaylists(token: string): Promise<number> {
  const lists = await soundcloudMyPlaylists(token);
  const library = useLibrary.getState();
  for (const playlist of lists) library.addSoundcloudPlaylist(playlist);
  useSettings.getState().set({ soundcloudSynced: true });
  return lists.length;
}
