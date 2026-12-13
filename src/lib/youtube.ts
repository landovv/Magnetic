import { youtubeMyPlaylists } from "./tauri";
import { useLibrary } from "../store/library";
import { useSettings } from "../store/settings";

/** Pulls every playlist of the signed-in YouTube account into the library and
 *  remembers that the initial sync happened, so deleted playlists stay deleted. */
export async function syncYoutubePlaylists(cookies?: string): Promise<number> {
  const lists = await youtubeMyPlaylists(cookies);
  const library = useLibrary.getState();
  for (const playlist of lists) library.addYoutubePlaylist(playlist);
  useSettings.getState().set({ ytSynced: true });
  return lists.length;
}
