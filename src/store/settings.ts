import { create } from "zustand";

export type ThemeMode = "dark" | "light" | "system";
export type Density = "compact" | "cozy" | "roomy";
export type BackgroundMode = "solid" | "ambient";
export type VisualizerMode = "wave" | "bars" | "off";

export type Settings = {
  theme: ThemeMode;
  accent: string;
  density: Density;
  radius: number;
  background: BackgroundMode;
  visualizer: VisualizerMode;
  /** quiet dots falling over the whole player */
  snow: boolean;
  speed: number;
  smooth: boolean;
  eqEnabled: boolean;
  eqPreset: string;
  eqGains: number[];
  reduceMotion: boolean;
  /** show the current track in the Discord profile */
  discordRpc: boolean;
  /** Yandex wave character: default | discover | favorite | popular */
  waveDiversity: string;
  /** path to a cookies.txt used for gated YouTube videos, empty for none */
  ytCookies: string;
  /** path to the saved Yandex Music sign-in cookies, empty when signed out */
  yaCookies: string;
  /** true once the account's playlists were pulled in at least once */
  yaSynced: boolean;
  /** true once the YouTube account's playlists were pulled in at least once */
  ytSynced: boolean;
  /** true once the VK account's playlists were pulled in at least once */
  vkSynced: boolean;
  /** hard cap for the downloaded-track cache, in megabytes (0 = unlimited) */
  cacheLimitMb: number;
  /** VK access token, used to read VK playlists and stream their tracks */
  vkToken: string;
  /** optional user agent that matches the VK token's client */
  vkUserAgent: string;
  /** path to the saved Spotify access token, empty when signed out */
  spotifyToken: string;
  /** true once the account's playlists were pulled in at least once */
  spotifySynced: boolean;
  /** path to the saved SoundCloud access token, empty when signed out */
  soundcloudToken: string;
  /** true once the account's playlists were pulled in at least once */
  soundcloudSynced: boolean;
};

export const EQ_BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

export const defaultSettings: Settings = {
  theme: "dark",
  accent: "#e0a24c",
  density: "cozy",
  radius: 10,
  background: "solid",
  visualizer: "wave",
  snow: false,
  speed: 1,
  smooth: true,
  eqEnabled: false,
  eqPreset: "flat",
  eqGains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  reduceMotion: false,
  discordRpc: false,
  waveDiversity: "discover",
  ytCookies: "",
  yaCookies: "",
  yaSynced: false,
  ytSynced: false,
  vkSynced: false,
  cacheLimitMb: 1024,
  vkToken: "",
  vkUserAgent: "",
  spotifyToken: "",
  spotifySynced: false,
  soundcloudToken: "",
  soundcloudSynced: false,
};

export const ACCENTS: { id: string; name: string; value: string }[] = [
  { id: "amber", name: "Янтарь", value: "#e0a24c" },
  { id: "ember", name: "Медь", value: "#c2724a" },
  { id: "sea", name: "Море", value: "#4f9e8b" },
  { id: "indigo", name: "Индиго", value: "#6f7bd0" },
  { id: "rose", name: "Роза", value: "#c8617c" },
  { id: "moss", name: "Мох", value: "#93a45c" },
  { id: "sky", name: "Небо", value: "#5b9bd5" },
  { id: "graphite", name: "Графит", value: "#9aa3a8" },
];

export const EQ_PRESETS: { id: string; name: string; gains: number[] }[] = [
  { id: "flat", name: "Ровно", gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { id: "bass", name: "Низ", gains: [6, 5, 3, 1, 0, 0, 0, 1, 2, 3] },
  { id: "vocal", name: "Голос", gains: [-2, -1, 0, 2, 4, 4, 3, 1, 0, -1] },
  { id: "night", name: "Ночь", gains: [-4, -3, -1, 1, 2, 3, 2, 1, -1, -2] },
  { id: "warm", name: "Тёплый", gains: [4, 3, 2, 0, -1, -1, 0, 1, 2, 1] },
];

type SettingsState = Settings & {
  set: (patch: Partial<Settings>) => void;
  setGain: (index: number, value: number) => void;
  applyPreset: (id: string) => void;
  reset: () => void;
  hydrate: (patch: Partial<Settings>) => void;
};

export const useSettings = create<SettingsState>((set, get) => ({
  ...defaultSettings,

  set: (patch) => set(patch),

  setGain: (index, value) => {
    const gains = [...get().eqGains];
    gains[index] = value;
    set({ eqGains: gains, eqPreset: "custom", eqEnabled: true });
  },

  applyPreset: (id) => {
    const preset = EQ_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    set({ eqPreset: id, eqGains: [...preset.gains] });
  },

  reset: () => set({ ...defaultSettings }),

  hydrate: (patch) => {
    const clean = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
    set(clean as Partial<Settings>);
  },
}));
