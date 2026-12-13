import { create } from "zustand";

export type ViewName = "home" | "search" | "wave" | "collection" | "playlist" | "now" | "settings" | "cabinet" | "people" | "profile";
export type View = { name: ViewName; id?: string };

type NavState = {
  view: View;
  stack: View[];
  cursor: number;
  canBack: boolean;
  canForward: boolean;
  go: (view: View) => void;
  replace: (view: View) => void;
  back: () => void;
  forward: () => void;
};

const same = (a: View, b: View) => a.name === b.name && a.id === b.id;

export const useNav = create<NavState>((set, get) => ({
  view: { name: "home" },
  stack: [{ name: "home" }],
  cursor: 0,
  canBack: false,
  canForward: false,

  go: (view) => {
    const { stack, cursor } = get();
    if (same(stack[cursor], view)) return;
    const trimmed = [...stack.slice(0, cursor + 1), view];
    set({ stack: trimmed, cursor: trimmed.length - 1, view, canBack: true, canForward: false });
  },

  replace: (view) => {
    const { stack, cursor } = get();
    const next = [...stack];
    next[cursor] = view;
    set({ stack: next, view });
  },

  back: () => {
    const { stack, cursor } = get();
    if (cursor <= 0) return;
    const c = cursor - 1;
    set({ cursor: c, view: stack[c], canBack: c > 0, canForward: true });
  },

  forward: () => {
    const { stack, cursor } = get();
    if (cursor >= stack.length - 1) return;
    const c = cursor + 1;
    set({ cursor: c, view: stack[c], canBack: true, canForward: c < stack.length - 1 });
  },
}));