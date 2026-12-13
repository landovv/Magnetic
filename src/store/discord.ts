import { create } from "zustand";

export type DiscordKind = "off" | "connecting" | "connected" | "not-running" | "invalid-id" | "unconfigured" | "error";

type DiscordStore = {
  kind: DiscordKind;
  /** raw backend message, kept for diagnostics and the title attribute */
  detail: string;
  set: (kind: DiscordKind, detail?: string) => void;
};

/** Connection state of the Discord bridge, shared by the presence loop and the
 *  settings panel. Nothing here is persisted: it only describes this session. */
export const useDiscord = create<DiscordStore>((set) => ({
  kind: "off",
  detail: "",
  set: (kind, detail = "") => set({ kind, detail }),
}));
