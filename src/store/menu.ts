import { create } from "zustand";
import type { ReactNode } from "react";

export type MenuEntry =
  | {
      kind: "item";
      label: string;
      icon?: ReactNode;
      /** secondary line, shown under the label for richer menus */
      hint?: string;
      /** marks the currently selected option */
      active?: boolean;
      onSelect: () => void;
      danger?: boolean;
    }
  | { kind: "label"; label: string }
  | { kind: "sep" };

type MenuState = {
  open: boolean;
  x: number;
  y: number;
  entries: MenuEntry[];
  /** who opened this menu, so an opener can toggle its own menu closed */
  source: string | null;
  show: (x: number, y: number, entries: MenuEntry[], source?: string | null) => void;
  hide: () => void;
};

export const useMenu = create<MenuState>((set) => ({
  open: false,
  x: 0,
  y: 0,
  entries: [],
  source: null,
  show: (x, y, entries, source = null) => set({ open: true, x, y, entries, source }),
  hide: () => set({ open: false, entries: [], source: null }),
}));
