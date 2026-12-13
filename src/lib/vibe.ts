import { allEntries, getPlayInfo, isLibraryTrack, type PlayInfo } from "../data/registry";

/** Four time-of-day moods. The greeting, the quote and the home hero's music
 *  all key off the same value, so they never disagree. */
export type Vibe = "morning" | "day" | "evening" | "night";

export type VibeMeta = {
  id: Vibe;
  label: string;
  title: string;
  eyebrow: string;
  hint: string;
  /** target energy/valence in 0…1 that tracks are matched against */
  energy: number;
  valence: number;
  /** soft ceiling: tracks above it are pushed down for this vibe */
  maxBpm?: number;
};

export const VIBES: Record<Vibe, VibeMeta> = {
  morning: {
    id: "morning",
    label: "Утро",
    title: "Утренний вайб",
    eyebrow: "Музыка по вайбу · Утро",
    hint: "Бодрое и светлое",
    energy: 0.72,
    valence: 0.62,
  },
  day: {
    id: "day",
    label: "День",
    title: "Дневной вайб",
    eyebrow: "Музыка по вайбу · День",
    hint: "Ритмичное для дел",
    energy: 0.62,
    valence: 0.55,
  },
  evening: {
    id: "evening",
    label: "Вечер",
    title: "Вечерний вайб",
    eyebrow: "Музыка по вайбу · Вечер",
    hint: "Спокойное и мелодичное",
    energy: 0.4,
    valence: 0.5,
  },
  night: {
    id: "night",
    label: "Ночь",
    title: "Ночной вайб",
    eyebrow: "Музыка по вайбу · Ночь",
    hint: "Тихое и атмосферное",
    energy: 0.24,
    valence: 0.45,
    maxBpm: 105,
  },
};

export const VIBE_ORDER: Vibe[] = ["morning", "day", "evening", "night"];

/** The vibe for a given local hour; also drives the hero greeting and quote. */
export function vibeOfHour(hour: number): Vibe {
  if (hour < 5) return "night";
  if (hour < 12) return "morning";
  if (hour < 18) return "day";
  if (hour < 23) return "evening";
  return "night";
}

/* ------------------------------------------------------------------------ */
/* Track features: energy + valence, from metadata first, from audio when we
   can actually decode a local file.                                       */

export type VibeFeatures = {
  energy: number;
  valence: number;
  bpm?: number;
  source: "text" | "audio";
};

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

function normalize(...parts: (string | undefined)[]): string {
  return parts
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .replace(/ё/g, "е");
}

/* Bilingual keyword stems. Russian entries are substrings, so "танц" catches
   «танцы», «танцевальный» and so on. Matched against title + artist + playlist. */
const HIGH_ENERGY = [
  "remix", "rmx", "club", "dance", "edm", "techno", "trance", "house", "dnb",
  "drum and bass", "bass", "banger", "trap", "phonk", "hardstyle", "hardcore",
  "punk", "metal", "rock", "rap", "hip-hop", "hip hop", "hiphop", "funk", "disco",
  "party", "energy", "power", "anthem", "boost", "speed", "драйв", "энерг", "бодр",
  "танц", "клуб", "вечеринк", "дискотек", "хит", "рэп", "рок", "метал", "панк",
  "фонк", "техно", "хаус", "бас", "дроп", "ускор", "разгон", "мощ", "сила",
  "зажига", "отрыв", "пляс", "кача", "бит",
];

const LOW_ENERGY = [
  "lullaby", "sleep", "ambient", "lofi", "lo-fi", "lo fi", "chill", "chillout",
  "relax", "calm", "soft", "piano", "acoustic", "ballad", "slow", "melancholy",
  "dream", "dreamy", "night", "moon", "rain", "waves", "meditation", "instrumental",
  "ost", "soundtrack", "колыбельн", "сон", "спокой", "тих", "мягк", "акуст",
  "пианино", "баллад", "медлен", "эмбиент", "лоу-фай", "лоуфай", "чилл", "расслаб",
  "медитац", "ночн", "луна", "дождь", "волн", "засыпа", "уютн", "лиричн", "нежн",
];

const POSITIVE = [
  "happy", "joy", "love", "sun", "sunshine", "summer", "smile", "celebrate", "fun",
  "spring", "light", "влюб", "любов", "солнц", "лето", "счаст", "радост", "улыб",
  "весел", "праздн", "хорош", "добр", "светл", "весна", "позитив", "тепл", "ярк",
];

const NEGATIVE = [
  "sad", "cry", "tears", "lonely", "pain", "loss", "goodbye", "broken", "hurt",
  "dark", "fear", "death", "miss you", "груст", "печаль", "слез", "одинок", "боль",
  "потер", "прощай", "разбит", "темн", "тревог", "страх", "тоск", "плач",
  "ненавист", "холод",
];

/** Cheap, instant estimate from the metadata every source gives us. */
export function textFeatures(info: PlayInfo): VibeFeatures {
  const text = normalize(info.title, info.artist, info.albumTitle);
  let energy = 0.5;
  let valence = 0.5;
  for (const kw of HIGH_ENERGY) if (text.includes(kw)) energy += 0.1;
  for (const kw of LOW_ENERGY) if (text.includes(kw)) energy -= 0.1;
  for (const kw of POSITIVE) if (text.includes(kw)) valence += 0.1;
  for (const kw of NEGATIVE) if (text.includes(kw)) valence -= 0.1;

  const d = info.duration || 0;
  if (d > 0) {
    if (d < 95) energy += 0.05; // very short cuts lean energetic
    if (d > 420) energy -= 0.12; // long pieces lean ambient/classical/mix
    if (d > 600) energy -= 0.1;
  }
  return { energy: clamp01(energy), valence: clamp01(valence), source: "text" };
}

/* ------------------------------------------------------------------------ */
/* Local audio analysis (Web Audio). Runs in the background, one queue at a
   time, and its results are cached so the work happens once per file.       */

const CACHE_KEY = "volna.vibe.v1";
const features = new Map<string, VibeFeatures>();
const tried = new Set<string>();
let saveTimer: number | undefined;

function loadCache(): void {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw) as {
      features?: Record<string, VibeFeatures>;
      tried?: string[];
    };
    for (const [id, feat] of Object.entries(data.features ?? {})) {
      if (feat && typeof feat.energy === "number" && typeof feat.valence === "number") {
        features.set(id, { ...feat, source: "audio" });
      }
    }
    for (const id of data.tried ?? []) tried.add(id);
  } catch {
    /* corrupt cache: start clean */
  }
}
loadCache();

function persistCache(): void {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    try {
      const audio: Record<string, VibeFeatures> = {};
      for (const [id, feat] of features) if (feat.source === "audio") audio[id] = feat;
      localStorage.setItem(CACHE_KEY, JSON.stringify({ features: audio, tried: [...tried] }));
    } catch {
      /* storage full: keep going, cache is only an optimisation */
    }
  }, 800);
}

export function featuresFor(info: PlayInfo): VibeFeatures {
  return features.get(info.id) ?? textFeatures(info);
}

/** Decodes a local file and measures how energetic and how bright it is.
 *  Returns null when the file cannot be read or decoded (non-local, too big,
 *  unsupported codec) — callers then just keep the metadata estimate. */
async function computeAudioFeatures(src: string): Promise<VibeFeatures | null> {
  const res = await fetch(src);
  if (!res.ok) return null;
  const raw = await res.arrayBuffer();
  if (raw.byteLength < 4096 || raw.byteLength > 60_000_000) return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  const ctx = new Ctor();
  try {
    const audio = await ctx.decodeAudioData(raw.slice(0));
    return featuresFromBuffer(audio);
  } finally {
    void ctx.close();
  }
}

function featuresFromBuffer(audio: AudioBuffer): VibeFeatures {
  const data = audio.getChannelData(0);
  const sr = audio.sampleRate || 44100;
  const frame = 1024;
  const hop = 512;
  const total = Math.max(1, Math.floor((data.length - frame) / hop));
  const step = Math.max(1, Math.floor(total / 4000)); // cap the work on long files

  const env: number[] = [];
  let sumSq = 0;
  let count = 0;
  let crossings = 0;
  let samples = 0;
  for (let f = 0; f < total; f += step) {
    const off = f * hop;
    let s = 0;
    for (let i = 0; i < frame; i++) {
      const v = data[off + i];
      s += v * v;
    }
    const rms = Math.sqrt(s / frame);
    env.push(rms);
    sumSq += rms * rms;
    count++;
    for (let i = off; i < off + frame - 1; i += 4) {
      if (data[i] >= 0 !== data[i + 1] >= 0) crossings++;
      samples++;
    }
  }

  const rms = Math.sqrt(sumSq / Math.max(1, count));
  const db = 20 * Math.log10(rms + 1e-6);
  // typical music sits around -24…-9 dB; stretch that across 0…1
  const energy = clamp01((db + 34) / 26);

  const brightness = samples ? crossings / samples : 0.12;
  const valence = clamp01(0.5 + (brightness - 0.12) * 1.4);

  const bpm = estimateBpm(env, (hop * step) / sr);
  return { energy, valence, bpm, source: "audio" };
}

/** Tempo from the autocorrelation of the onset envelope — a light BPM proxy,
 *  good enough to keep very fast tracks out of the night vibe. */
function estimateBpm(env: number[], sampleSec: number): number | undefined {
  if (env.length < 24 || sampleSec <= 0) return undefined;
  const onset = new Array<number>(env.length).fill(0);
  for (let i = 1; i < env.length; i++) onset[i] = Math.max(0, env[i] - env[i - 1]);

  const minLag = Math.max(1, Math.round(60 / 180 / sampleSec));
  const maxLag = Math.min(onset.length - 1, Math.round(60 / 60 / sampleSec));
  let bestLag = -1;
  let best = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    for (let i = lag; i < onset.length; i++) corr += onset[i] * onset[i - lag];
    corr /= onset.length - lag;
    if (corr > best) {
      best = corr;
      bestLag = lag;
    }
  }
  if (bestLag < 0 || best <= 0) return undefined;
  const bpm = 60 / (bestLag * sampleSec);
  return bpm >= 40 && bpm <= 220 ? Math.round(bpm) : undefined;
}

const analyzing = new Set<string>();
let active = 0;
const waiters: Array<() => void> = [];
const MAX_CONCURRENT = 2;

async function analyzeLocal(info: PlayInfo): Promise<void> {
  if (!info.src || features.get(info.id)?.source === "audio" || analyzing.has(info.id)) return;
  analyzing.add(info.id);
  try {
    const result = await computeAudioFeatures(info.src);
    if (result) {
      features.set(info.id, result);
      persistCache();
    } else {
      tried.add(info.id);
      persistCache();
    }
  } catch {
    tried.add(info.id);
    persistCache();
  } finally {
    analyzing.delete(info.id);
  }
}

function runSlot(fn: () => Promise<void>): void {
  if (active >= MAX_CONCURRENT) {
    waiters.push(() => void runSlot(fn));
    return;
  }
  active++;
  void fn().finally(() => {
    active--;
    const next = waiters.shift();
    if (next) next();
  });
}

/** Warms the audio cache for a batch of local tracks, without blocking playback. */
export function primeVibeAudio(ids: string[], budget = 10): void {
  let started = 0;
  for (const id of ids) {
    if (started >= budget) break;
    if (!id.startsWith("local:") || tried.has(id) || features.get(id)?.source === "audio") continue;
    const info = getPlayInfo(id);
    if (!info) continue;
    started++;
    runSlot(() => analyzeLocal(info));
  }
}

/* ------------------------------------------------------------------------ */
/* Selection.                                                               */

function vibeScore(f: VibeFeatures, target: VibeMeta): number {
  const dEnergy = Math.abs(f.energy - target.energy);
  const dValence = Math.abs(f.valence - target.valence);
  let score = 1 - (0.62 * dEnergy + 0.38 * dValence);
  if (target.maxBpm && f.bpm && f.bpm > target.maxBpm) score -= 0.18;
  return score;
}

function shuffle<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Every real track the listener actually has (files, imported playlists). */
export function vibePool(): PlayInfo[] {
  return allEntries().filter((entry) => isLibraryTrack(entry.id));
}

/** Tracks of the listener's own library, best-matched to a vibe first. The
 *  head of the list is shuffled so the same session does not repeat verbatim. */
export function buildVibeQueue(vibe: Vibe, limit = 60): string[] {
  const target = VIBES[vibe];
  const pool = vibePool();
  if (!pool.length) return [];
  const scored = pool
    .map((info) => ({ id: info.id, score: vibeScore(featuresFor(info), target) }))
    .sort((a, b) => b.score - a.score);
  const head = scored.slice(0, Math.min(limit, scored.length));
  return shuffle(head.map((item) => item.id));
}
