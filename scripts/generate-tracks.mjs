// Generates the demo record collection as WAV files in public/tracks.
// Each track is a short instrumental rendered from a seeded spec, so the player
// has real, license-free audio to stream, scrub and meter. Run: node scripts/generate-tracks.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "..", "public", "tracks");
const SAMPLE_RATE = 22050;

const NOTES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const midi = (name) => {
  const [letter, accidental, octave] = name.match(/([A-G])(#?)(\d)/).slice(1);
  return NOTES[letter] + (accidental === "#" ? 1 : 0) + (Number(octave) + 1) * 12;
};
const freq = (m) => 440 * 2 ** ((m - 69) / 12);

const MINOR = [0, 2, 3, 5, 7, 8, 10];
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const DORIAN = [0, 2, 3, 5, 7, 9, 10];
const scaleOf = (mode) => (mode === "major" ? MAJOR : mode === "dorian" ? DORIAN : MINOR);

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function render(spec) {
  const total = Math.floor(spec.sec * SAMPLE_RATE) + SAMPLE_RATE; // one second of tail
  const buf = new Float32Array(total);
  const rnd = mulberry32(spec.seed);
  const scale = scaleOf(spec.mode);
  const beat = 60 / spec.bpm;
  const bar = beat * 4;

  const deg = (d) => {
    const oct = Math.floor(d / scale.length);
    return scale[((d % scale.length) + scale.length) % scale.length] + oct * 12;
  };

  const add = (start, dur, fn) => {
    const s0 = Math.max(0, Math.floor(start * SAMPLE_RATE));
    const n = Math.floor(dur * SAMPLE_RATE);
    for (let i = 0; i < n; i++) {
      const t = i / SAMPLE_RATE;
      const env = fn(t, i / n);
      if (env !== 0 && s0 + i < total) buf[s0 + i] += env;
    }
  };

  // Warm pad: three detuned partials per chord tone, slow swell.
  const padTone = (rootMidi, startSec, durSec, level) => {
    const f = freq(rootMidi);
    add(startSec, durSec, (t, phase) => {
      const swell = Math.min(1, phase * 3.2) * Math.min(1, (1 - phase) * 3.2);
      const trem = 0.86 + 0.14 * Math.sin(2 * Math.PI * 0.11 * t);
      const body =
        Math.sin(2 * Math.PI * f * t) * 0.6 +
        Math.sin(2 * Math.PI * f * 2.002 * t) * 0.2 +
        Math.sin(2 * Math.PI * f * 0.5 * t) * 0.28;
      return body * swell * trem * level;
    });
  };

  // Plucked arpeggio voice.
  const pluck = (rootMidi, startSec, level) => {
    const f = freq(rootMidi);
    add(startSec, 0.9, (t) => {
      const env = Math.exp(-t * (spec.bright ? 7 : 5));
      return (
        Math.sin(2 * Math.PI * f * t) * 0.7 +
        Math.sin(2 * Math.PI * f * 2.01 * t) * 0.22 * Math.exp(-t * 9)
      ) * env * level;
    });
  };

  const kick = (startSec, level) => {
    add(startSec, 0.34, (t) => {
      const f = 92 * Math.exp(-t * 22) + 44;
      return Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 8) * level;
    });
  };

  const hat = (startSec, level) => {
    add(startSec, 0.09, (t, phase) => {
      const env = Math.exp(-t * 46) * (1 - phase * 0.2);
      return (rnd() * 2 - 1) * env * level;
    });
  };

  const bars = Math.floor(spec.sec / bar);
  const prog = spec.progression;
  for (let b = 0; b < bars; b++) {
    const d = prog[b % prog.length];
    const root = spec.root + deg(d);
    const t = b * bar;
    // pad triad
    padTone(root, t, bar * 1.05, spec.pad);
    padTone(root + deg(2), t, bar * 1.05, spec.pad * 0.8);
    padTone(root + deg(4), t, bar * 1.05, spec.pad * 0.7);
    // bass on 1 and 3
    add(t, beat * 1.7, (u) => Math.sin(2 * Math.PI * freq(root - 12) * u) * Math.exp(-u * 2.4) * spec.bass);
    add(t + beat * 2, beat * 1.4, (u) => Math.sin(2 * Math.PI * freq(root - 12) * u) * Math.exp(-u * 2.6) * spec.bass * 0.85);
    // arpeggio
    if (spec.arp > 0) {
      const steps = [0, 2, 4, 2, 4, 6, 4, 2];
      for (let s = 0; s < 8; s++) {
        if (rnd() > spec.arp + 0.2) continue;
        pluck(root + deg(steps[s]) + 12, t + (s * beat) / 2, 0.22 * spec.arp);
      }
    }
    // drums
    if (spec.drums > 0) {
      kick(t, 0.5 * spec.drums);
      kick(t + beat * 2, 0.42 * spec.drums);
      for (let s = 0; s < 8; s++) hat(t + (s * beat) / 2 + beat / 4, 0.07 * spec.drums);
    }
  }

  // Soft tape floor and gentle one-pole lowpass for warmth.
  const noise = () => {
    let last = 0;
    for (let i = 0; i < total; i++) {
      const n = (rnd() * 2 - 1) * 0.012;
      last += 0.5 * (n - last);
      buf[i] += last;
    }
  };
  noise();

  const lp = spec.tone ?? 0.5; // 0 = dark, 1 = open
  let state = 0;
  const cutoff = 0.08 + lp * 0.5;
  for (let i = 0; i < total; i++) {
    state += cutoff * (buf[i] - state);
    buf[i] = state;
  }

  // Normalize to a calm listening level with soft clipping.
  let peak = 0;
  for (let i = 0; i < total; i++) peak = Math.max(peak, Math.abs(buf[i]));
  const gain = peak > 0 ? (spec.gain ?? 0.82) / peak : 1;
  // 120 ms fade in/out so scrubbing never clicks.
  const fade = Math.floor(0.12 * SAMPLE_RATE);
  for (let i = 0; i < total; i++) {
    let v = buf[i] * gain;
    if (i < fade) v *= i / fade;
    if (i > total - fade) v *= (total - i) / fade;
    buf[i] = Math.tanh(v * 1.1);
  }
  return buf;
}

function writeWav(path, samples) {
  const n = samples.length;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + n * 2, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(n * 2, 40);
  const body = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    body.writeInt16LE(Math.round(s * 32767), i * 2);
  }
  writeFileSync(path, Buffer.concat([header, body]));
}

// id, seconds, musical parameters. Kept in sync with src/data/library.ts.
export const SPECS = [
  { id: "t01", sec: 44, bpm: 78, root: midi("A3"), mode: "major", progression: [0, 3, 4, 3], arp: 0.5, drums: 0.3, pad: 0.5, bass: 0.5, tone: 0.6, bright: true, seed: 101 },
  { id: "t02", sec: 38, bpm: 72, root: midi("F3"), mode: "major", progression: [5, 3, 0, 4], arp: 0.35, drums: 0.22, pad: 0.55, bass: 0.45, tone: 0.55, seed: 102 },
  { id: "t03", sec: 47, bpm: 84, root: midi("C4"), mode: "dorian", progression: [0, 6, 3, 4], arp: 0.55, drums: 0.32, pad: 0.5, bass: 0.5, tone: 0.62, bright: true, seed: 103 },
  { id: "t04", sec: 41, bpm: 96, root: midi("D3"), mode: "minor", progression: [0, 5, 3, 6], arp: 0.6, drums: 0.5, pad: 0.45, bass: 0.55, tone: 0.5, seed: 104 },
  { id: "t05", sec: 36, bpm: 104, root: midi("G3"), mode: "minor", progression: [0, 3, 4, 4], arp: 0.62, drums: 0.55, pad: 0.4, bass: 0.55, tone: 0.48, seed: 105 },
  { id: "t06", sec: 44, bpm: 92, root: midi("E3"), mode: "minor", progression: [0, 6, 5, 4], arp: 0.5, drums: 0.45, pad: 0.48, bass: 0.55, tone: 0.5, seed: 106 },
  { id: "t07", sec: 46, bpm: 68, root: midi("B3"), mode: "minor", progression: [0, 4, 5, 3], arp: 0.4, drums: 0.18, pad: 0.6, bass: 0.45, tone: 0.4, seed: 107 },
  { id: "t08", sec: 40, bpm: 64, root: midi("A3"), mode: "minor", progression: [0, 3, 5, 5], arp: 0.3, drums: 0.14, pad: 0.62, bass: 0.42, tone: 0.36, seed: 108 },
  { id: "t09", sec: 42, bpm: 88, root: midi("D4"), mode: "minor", progression: [0, 5, 6, 4], arp: 0.55, drums: 0.42, pad: 0.46, bass: 0.5, tone: 0.52, seed: 109 },
  { id: "t10", sec: 45, bpm: 74, root: midi("C3"), mode: "minor", progression: [0, 4, 3, 5], arp: 0.42, drums: 0.3, pad: 0.56, bass: 0.5, tone: 0.44, seed: 110 },
  { id: "t11", sec: 39, bpm: 80, root: midi("G3"), mode: "dorian", progression: [0, 3, 6, 1], arp: 0.48, drums: 0.34, pad: 0.5, bass: 0.48, tone: 0.5, seed: 111 },
  { id: "t12", sec: 43, bpm: 86, root: midi("F3"), mode: "minor", progression: [0, 5, 3, 3], arp: 0.5, drums: 0.4, pad: 0.48, bass: 0.5, tone: 0.5, seed: 112 },
  { id: "t13", sec: 46, bpm: 70, root: midi("E4"), mode: "major", progression: [0, 4, 3, 5], arp: 0.44, drums: 0.2, pad: 0.58, bass: 0.44, tone: 0.58, bright: true, seed: 113 },
  { id: "t14", sec: 41, bpm: 66, root: midi("B3"), mode: "major", progression: [3, 4, 0, 5], arp: 0.34, drums: 0.16, pad: 0.6, bass: 0.42, tone: 0.54, seed: 114 },
  { id: "t15", sec: 44, bpm: 76, root: midi("A3"), mode: "dorian", progression: [0, 3, 5, 6], arp: 0.5, drums: 0.28, pad: 0.52, bass: 0.48, tone: 0.5, seed: 115 },
  { id: "t16", sec: 43, bpm: 100, root: midi("C4"), mode: "minor", progression: [0, 6, 3, 4], arp: 0.64, drums: 0.5, pad: 0.42, bass: 0.54, tone: 0.52, seed: 116 },
  { id: "t17", sec: 37, bpm: 94, root: midi("F3"), mode: "minor", progression: [0, 3, 4, 6], arp: 0.58, drums: 0.46, pad: 0.44, bass: 0.52, tone: 0.5, seed: 117 },
  { id: "t18", sec: 45, bpm: 90, root: midi("D3"), mode: "minor", progression: [0, 5, 6, 4], arp: 0.56, drums: 0.48, pad: 0.46, bass: 0.54, tone: 0.52, seed: 118 },
];

const only = process.argv.slice(2).filter((a) => !a.startsWith("-"));
mkdirSync(outDir, { recursive: true });
let made = 0;
for (const spec of SPECS) {
  if (only.length && !only.includes(spec.id)) continue;
  const samples = render(spec);
  const file = join(outDir, `${spec.id}.wav`);
  writeWav(file, samples);
  made++;
  console.log(`${spec.id}.wav  ${spec.sec}s  ${(samples.length * 2 / 1048576).toFixed(2)} MB`);
}
console.log(`\n${made} track(s) written to ${outDir}`);
