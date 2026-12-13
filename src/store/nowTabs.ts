import { create } from "zustand";

export type NowTab = "queue" | "lyrics";

type NowTabs = {
  tab: NowTab;
  setTab: (tab: NowTab) => void;
};

/** Which panel the right side of the player shows: the queue or the lyrics.
 *  Kept outside the view so the player bar can open lyrics directly. */
export const useNowTabs = create<NowTabs>((set) => ({
  tab: "queue",
  setTab: (tab) => set({ tab }),
}));