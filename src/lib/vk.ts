import { vkMyPlaylists } from "./tauri";
import { useLibrary } from "../store/library";
import { useSettings } from "../store/settings";

/** Pulls every playlist of the signed-in VK account into the library and
 *  remembers that the initial sync happened, so deleted playlists stay deleted. */
export async function syncVkPlaylists(token: string, userAgent?: string): Promise<number> {
  const lists = await vkMyPlaylists(token, userAgent);
  const library = useLibrary.getState();
  for (const playlist of lists) library.addVkPlaylist(playlist);
  useSettings.getState().set({ vkSynced: true });
  return lists.length;
}
