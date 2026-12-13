// A single HTMLAudioElement routed through a Web Audio graph:
// source -> 10-band EQ -> analyser -> volume -> fade -> destination.
// The meters and the equalizer read and shape the real signal.

import { EQ_BANDS } from "../store/settings";

type EngineEvent = "ended" | "timeupdate" | "loadedmetadata" | "durationchange" | "play" | "pause" | "error";

/** Maps a 0..1 slider position to amplitude with a perceptual curve. Loudness is
 *  heard logarithmically, so a linear gain keeps the bottom half of the slider
 *  sounding loud and only fades right at the very edge; raising the position to
 *  a power makes the low end fall away the way the ear expects. */
function positionToGain(position: number): number {
  const clamped = Math.max(0, Math.min(1, position));
  return Math.pow(clamped, 2.5);
}

class AudioEngine {
  private el: HTMLAudioElement;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private volumeGain: GainNode | null = null;
  private fadeGain: GainNode | null = null;
  private filters: BiquadFilterNode[] = [];
  private freq: Uint8Array = new Uint8Array(0);
  private wave: Uint8Array = new Uint8Array(0);
  private listeners = new Map<EngineEvent, Set<() => void>>();
  private fadeMs = 320;
  private targetVolume = 0.8;
  private eqGains = new Array(EQ_BANDS.length).fill(0);
  private eqEnabled = false;

  constructor() {
    this.el = new Audio();
    this.el.preload = "metadata";
    this.el.crossOrigin = "anonymous";
    this.el.volume = 1;
    for (const event of ["ended", "timeupdate", "loadedmetadata", "durationchange", "play", "pause", "error"] as EngineEvent[]) {
      this.el.addEventListener(event, () => this.emit(event));
    }
  }

  on(event: EngineEvent, cb: () => void) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(cb);
    return () => this.listeners.get(event)!.delete(cb);
  }

  private emit(event: EngineEvent) {
    this.listeners.get(event)?.forEach((cb) => cb());
  }

  private ensureGraph() {
    if (this.ctx) return;
    const Ctx: typeof AudioContext | undefined =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    try {
      this.ctx = new Ctx();
      const source = this.ctx.createMediaElementSource(this.el);

      let node: AudioNode = source;
      this.filters = EQ_BANDS.map((frequency, i) => {
        const filter = this.ctx!.createBiquadFilter();
        filter.type = i === 0 ? "lowshelf" : i === EQ_BANDS.length - 1 ? "highshelf" : "peaking";
        filter.frequency.value = frequency;
        filter.Q.value = 1;
        filter.gain.value = 0;
        node.connect(filter);
        node = filter;
        return filter;
      });

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.82;
      this.volumeGain = this.ctx.createGain();
      this.volumeGain.gain.value = positionToGain(this.targetVolume);
      this.fadeGain = this.ctx.createGain();
      this.fadeGain.gain.value = 1;

      node.connect(this.analyser);
      this.analyser.connect(this.volumeGain);
      this.volumeGain.connect(this.fadeGain);
      this.fadeGain.connect(this.ctx.destination);

      // Once Web Audio owns the signal, volume is handled by volumeGain. The
      // element's own volume still scales the MediaElementSourceNode in Chrome,
      // so a mute applied before the graph existed would otherwise silence the
      // stream for good. Keep it wide open here.
      this.el.volume = 1;

      this.freq = new Uint8Array(this.analyser.frequencyBinCount);
      this.wave = new Uint8Array(this.analyser.fftSize);
      this.applyEq(this.ctx, 0);
    } catch (error) {
      console.warn("[volna] audio graph unavailable, meters stay quiet", error);
    }
  }

  private applyEq(ctx: AudioContext, ramp: number) {
    const now = ctx.currentTime;
    this.filters.forEach((filter, i) => {
      const value = this.eqEnabled ? this.eqGains[i] ?? 0 : 0;
      if (ramp > 0) filter.gain.setTargetAtTime(value, now, ramp);
      else filter.gain.value = value;
    });
  }

  load(src: string) {
    if (this.el.src.endsWith(src)) return;
    this.el.src = src;
    this.el.load();
  }

  async play() {
    this.ensureGraph();
    if (this.ctx?.state === "suspended") await this.ctx.resume().catch(() => {});
    await this.el.play().catch(() => {});
    if (this.fadeGain && this.ctx && this.fadeMs > 0) {
      const now = this.ctx.currentTime;
      this.fadeGain.gain.cancelScheduledValues(now);
      this.fadeGain.gain.setValueAtTime(Math.max(0.0001, this.fadeGain.gain.value), now);
      this.fadeGain.gain.linearRampToValueAtTime(1, now + this.fadeMs / 1000);
    } else if (this.fadeGain) {
      this.fadeGain.gain.value = 1;
    }
  }

  pause() {
    if (this.fadeGain && this.ctx && this.fadeMs > 0 && !this.el.paused) {
      const now = this.ctx.currentTime;
      this.fadeGain.gain.cancelScheduledValues(now);
      this.fadeGain.gain.setValueAtTime(this.fadeGain.gain.value, now);
      this.fadeGain.gain.linearRampToValueAtTime(0.0001, now + this.fadeMs / 1000);
      window.setTimeout(() => this.el.pause(), this.fadeMs + 40);
    } else {
      this.el.pause();
    }
  }

  seek(seconds: number) {
    if (Number.isFinite(seconds)) this.el.currentTime = Math.max(0, seconds);
  }

  setVolume(value: number) {
    this.targetVolume = Math.max(0, Math.min(1, value));
    const gain = positionToGain(this.targetVolume);
    if (this.volumeGain && this.ctx) {
      this.volumeGain.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.015);
      this.el.volume = 1;
    } else {
      this.el.volume = gain;
    }
  }

  setSpeed(rate: number) {
    this.el.playbackRate = Math.max(0.5, Math.min(2, rate));
  }

  setFadeMs(ms: number) {
    this.fadeMs = Math.max(0, Math.min(2000, ms));
  }

  setEq(gains: number[], enabled: boolean) {
    this.eqGains = gains;
    this.eqEnabled = enabled;
    if (this.ctx) this.applyEq(this.ctx, 0.02);
  }

  get currentTime() { return this.el.currentTime; }
  get duration() { return this.el.duration; }
  get paused() { return this.el.paused; }
  get src() { return this.el.src; }

  /** Log-spaced spectrum, n bands in 0..1. */
  getBands(n: number): number[] {
    if (!this.analyser || this.freq.length === 0) return new Array(n).fill(0);
    this.analyser.getByteFrequencyData(this.freq as Uint8Array<ArrayBuffer>);
    const bins = this.freq.length;
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      const lo = Math.floor(bins * 0.5 * Math.pow(i / n, 1.7));
      const hi = Math.max(lo + 1, Math.floor(bins * 0.5 * Math.pow((i + 1) / n, 1.7)));
      let sum = 0;
      for (let b = lo; b < hi; b++) sum += this.freq[b];
      const avg = sum / (hi - lo) / 255;
      out.push(this.paused ? 0 : Math.min(1, avg * 1.6));
    }
    return out;
  }

  /** Time-domain samples in 0..255 for the level display. */
  getWaveform(): Uint8Array {
    if (!this.analyser || this.wave.length === 0) return new Uint8Array(256);
    this.analyser.getByteTimeDomainData(this.wave as Uint8Array<ArrayBuffer>);
    return this.wave;
  }

  /** Overall level 0..1 from the low and mid spectrum. */
  getLevel(): number {
    const bands = this.getBands(12);
    const weighted = bands.slice(1, 9);
    if (!weighted.length) return 0;
    return Math.min(1, (weighted.reduce((a, b) => a + b, 0) / weighted.length) * 1.9);
  }
}

export const engine = new AudioEngine();

/** Deterministic fake waveform peaks for a track, used for the seek bar. */
export function trackPeaks(id: string, count = 96): number[] {
  let seed = 2166136261;
  for (let i = 0; i < id.length; i++) {
    seed ^= id.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  const rand = () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const peaks: number[] = [];
  let energy = 0.5;
  for (let i = 0; i < count; i++) {
    const envelope = 0.55 + 0.45 * Math.sin((i / count) * Math.PI);
    energy = energy * 0.6 + rand() * 0.4;
    peaks.push(Math.max(0.12, Math.min(1, energy * envelope * (0.7 + rand() * 0.6))));
  }
  return peaks;
}
