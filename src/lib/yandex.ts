import { yandexMyPlaylists } from "./tauri";
import { useLibrary } from "../store/library";
import { useSettings } from "../store/settings";

/** Pulls every playlist of the signed-in Yandex account into the library and
 *  remembers that the initial sync happened, so deleted playlists stay deleted. */
export async function syncYandexPlaylists(cookies: string): Promise<number> {
  const lists = await yandexMyPlaylists(cookies);
  const library = useLibrary.getState();
  for (const playlist of lists) library.addYandexPlaylist(playlist);
  useSettings.getState().set({ yaSynced: true });
  return lists.length;
}
