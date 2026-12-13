import { create } from "zustand";

/** A public playlist of another user, resolved and ready to open in PlaylistView. */
export type SharedPlaylistView = {
  /** id of the share row — also the playlist id used in navigation */
  id: string;
  title: string;
  /** @handle of the owner */
  owner: string;
  /** registry track ids, already registered so they resolve and play */
  trackIds: string[];
};

type SocialState = {
  shared: Record<string, SharedPlaylistView>;
  /** Adds (or refreshes) shared playlists, usually after loading a profile. */
  put: (playlists: SharedPlaylistView[]) => void;
};

export const useSocial = create<SocialState>((set) => ({
  shared: {},
  put: (playlists) =>
    set((state) => {
      const shared = { ...state.shared };
      for (const playlist of playlists) shared[playlist.id] = playlist;
      return { shared };
    }),
}));