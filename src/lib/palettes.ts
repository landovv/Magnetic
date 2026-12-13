import type { PaletteId } from "../data/library";

export type Palette = {
  /** cover ground */
  base: string;
  /** cover ink for the composition marks */
  ink: string;
  /** the one saturated tone on the cover */
  accent: string;
  /** soft wash used behind the composition, inside the moment only */
  glow: string;
};

// Cover art is the one place the collection carries color. Every palette is
// drawn from the world of the record shelf: warm paper, oxide, teal glass.
export const palettes: Record<PaletteId, Palette> = {
  ember: { base: "#2a1d14", ink: "#f0d8b4", accent: "#d98a3d", glow: "#6b3f1d" },
  teal: { base: "#0f211f", ink: "#dbe7e0", accent: "#4f9e8b", glow: "#1d4a44" },
  rust: { base: "#241713", ink: "#f0d9cb", accent: "#c2603a", glow: "#60301f" },
  sage: { base: "#191f15", ink: "#e6e9d6", accent: "#93a45c", glow: "#3c472a" },
  night: { base: "#141522", ink: "#dbd9ef", accent: "#7079cf", glow: "#2b2f5e" },
  sand: { base: "#211c12", ink: "#f0e5c7", accent: "#c9a24a", glow: "#5a4a20" },
  clay: { base: "#221711", ink: "#efdccd", accent: "#b9765a", glow: "#5b332a" },
};
