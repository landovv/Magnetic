import { useEffect, useRef } from "react";
import { engine } from "../audio/engine";
import { useSettings } from "../store/settings";
import { resolveTheme, hexToRgb } from "../lib/theme";

/** Current accent and neutral as "r, g, b" strings, read from the live theme. */
function palette() {
  const s = useSettings.getState();
  const [r, g, b] = hexToRgb(s.accent);
  return {
    accent: `${r}, ${g}, ${b}`,
    neutral: resolveTheme(s.theme) === "light" ? "31, 27, 22" : "239, 233, 222",
  };
}

// Each visualization redraws only while audio is playing, so nothing animates
// for its own sake. When paused they render one calm static frame.

export function Wave({ active, className }: { active: boolean; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let raf = 0;
    let phase = 0;
    let last = performance.now();

    const size = () => {
      const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      return { w, h };
    };

    const draw = (now: number) => {
      const { w, h } = size();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (active) phase += dt;
      const { accent, neutral } = palette();
      ctx.clearRect(0, 0, w, h);
      const mid = h / 2;
      const level = active ? engine.getLevel() : 0.26;
      const amp = h * (0.08 + level * 0.34);

      const stroke = (k: number, a: number) => {
        ctx.beginPath();
        for (let x = 0; x <= w; x += 2) {
          const u = x / w;
          const y = mid + Math.sin(u * Math.PI * 2 * k + phase * (1.1 + k * 0.25)) * amp * a;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
      };

      ctx.strokeStyle = `rgba(${neutral}, 0.05)`;
      ctx.lineWidth = 1;
      for (let i = 1; i < 6; i++) {
        const y = (h / 6) * i;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      // Symmetric ribbon: mirror the curve so the fill tapers to nothing at
      // every zero crossing instead of ending on a hard flat edge.
      stroke(3.0, 1.0);
      for (let x = w; x >= 0; x -= 2) {
        const u = x / w;
        const y = mid - Math.sin(u * Math.PI * 2 * 3.0 + phase * (1.1 + 3.0 * 0.25)) * amp;
        ctx.lineTo(x, y);
      }
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, mid - amp, 0, mid + amp);
      grad.addColorStop(0, `rgba(${accent}, 0)`);
      grad.addColorStop(0.5, `rgba(${accent}, 0.16)`);
      grad.addColorStop(1, `rgba(${accent}, 0)`);
      ctx.fillStyle = grad;
      ctx.fill();

      stroke(3.0, 1.0);
      ctx.strokeStyle = `rgba(${accent}, 0.92)`;
      ctx.lineWidth = 1.8 * dpr;
      ctx.lineJoin = "round";
      ctx.stroke();

      stroke(5.1, 0.5);
      ctx.strokeStyle = `rgba(${accent}, 0.32)`;
      ctx.lineWidth = 1.2 * dpr;
      ctx.stroke();

      stroke(1.6, 0.72);
      ctx.strokeStyle = `rgba(${neutral}, 0.4)`;
      ctx.lineWidth = 1.2 * dpr;
      ctx.stroke();

      if (active) raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    const onResize = () => {
      if (!active) draw(performance.now());
    };
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
    };
  }, [active]);
  return <canvas ref={ref} className={className} aria-hidden />;
}

export function Spectrum({ active, className }: { active: boolean; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let raf = 0;
    let smooth = new Array(56).fill(0);

    const draw = () => {
      const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const { accent } = palette();
      ctx.clearRect(0, 0, w, h);
      const bands = engine.getBands(56);
      smooth = smooth.map((v, i) => v * 0.6 + (bands[i] || 0) * 0.4);
      const mid = h / 2;
      const bw = w / smooth.length;

      ctx.beginPath();
      for (let i = 0; i < smooth.length; i++) {
        const x = i * bw + bw / 2;
        const y = mid - smooth[i] * (h * 0.44);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      for (let i = smooth.length - 1; i >= 0; i--) {
        const x = i * bw + bw / 2;
        ctx.lineTo(x, mid + smooth[i] * (h * 0.44));
      }
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, `rgba(${accent}, 0.26)`);
      grad.addColorStop(0.5, `rgba(${accent}, 0.08)`);
      grad.addColorStop(1, `rgba(${accent}, 0.26)`);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = `rgba(${accent}, 0.85)`;
      ctx.lineWidth = 1.4 * dpr;
      ctx.stroke();

      if (active) raf = requestAnimationFrame(draw);
    };

    draw();
    if (active) raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [active]);
  return <canvas ref={ref} className={className} aria-hidden />;
}

export function Level({ active, className }: { active: boolean; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let raf = 0;

    const draw = () => {
      const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const { accent, neutral } = palette();
      ctx.clearRect(0, 0, w, h);
      const mid = h / 2;
      ctx.strokeStyle = `rgba(${neutral}, 0.12)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, mid);
      ctx.lineTo(w, mid);
      ctx.stroke();

      const data = active ? engine.getWaveform() : null;
      ctx.beginPath();
      if (data && data.length) {
        for (let x = 0; x < w; x++) {
          const v = (data[Math.floor((x / w) * data.length)] - 128) / 128;
          const y = mid - v * (h * 0.42);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
      } else {
        ctx.moveTo(0, mid);
        ctx.lineTo(w, mid);
      }
      ctx.strokeStyle = `rgba(${accent}, 0.8)`;
      ctx.lineWidth = 1.4 * dpr;
      ctx.stroke();

      if (active) raf = requestAnimationFrame(draw);
    };

    draw();
    if (active) raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [active]);
  return <canvas ref={ref} className={className} aria-hidden />;
}

export function Seek({
  peaks,
  progress,
  onSeek,
  disabled,
}: {
  peaks: number[];
  progress: number;
  onSeek: (fraction: number) => void;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const dragging = useRef(false);
  /** Fraction currently painted. The playhead eases here instead of jumping
   *  when a new track resets the position, but follows seeks immediately. */
  const shownRef = useRef(progress);
  const lastSeek = useRef(0);
  const playAnim = useRef(0);
  const playFrom = useRef(0);
  const playTarget = useRef(progress);
  const playStarted = useRef(0);
  const drawRef = useRef<() => void>(() => {});
  /** Heights currently painted; a new track's waveform eases into them. */
  const barsRef = useRef<number[]>([]);
  const fromRef = useRef<number[]>([]);
  const toRef = useRef<number[]>([]);
  const animRef = useRef(0);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const draw = () => {
      const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const { accent, neutral } = palette();
      ctx.clearRect(0, 0, w, h);
      const bars = barsRef.current;
      const n = bars.length;
      const bw = w / n;
      const mid = h / 2;
      const played = Math.max(0, Math.min(1, shownRef.current));
      for (let i = 0; i < n; i++) {
        const bh = Math.max(2 * dpr, bars[i] * (h * 0.8));
        const x = i * bw + bw * 0.18;
        const barW = bw * 0.64;
        ctx.fillStyle = i / n <= played ? `rgba(${accent}, 0.92)` : `rgba(${neutral}, 0.16)`;
        ctx.beginPath();
        ctx.roundRect(x, mid - bh / 2, barW, bh, Math.min(2 * dpr, barW / 2));
        ctx.fill();
      }
      const px = played * w;
      ctx.fillStyle = `rgba(${neutral}, 0.85)`;
      ctx.beginPath();
      ctx.roundRect(px - dpr, 0, 2 * dpr, h, dpr);
      ctx.fill();
    };
    drawRef.current = draw;

    // A new track deforms the bars instead of snapping: every bar follows its
    // own short arc, staggered so the change ripples across the waveform.
    if (animRef.current) cancelAnimationFrame(animRef.current);
    animRef.current = 0;

    if (barsRef.current.length !== peaks.length) {
      // First paint, or a different bar count: take the shape as it is.
      barsRef.current = [...peaks];
      draw();
    } else {
      const from = [...barsRef.current];
      const to = [...peaks];
      const unchanged = from.every((value, i) => Math.abs(value - to[i]) < 0.001);
      const still =
        document.documentElement.dataset.motion === "reduced" ||
        (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false);
      if (unchanged || still) {
        barsRef.current = to;
        draw();
      } else {
        fromRef.current = from;
        toRef.current = to;
        const started = performance.now();
        const STAGGER = 1.1;
        const DURATION = 430;
        const tick = (now: number) => {
          const elapsed = now - started;
          const bars = barsRef.current;
          let settled = true;
          for (let i = 0; i < bars.length; i++) {
            const local = (elapsed - i * STAGGER) / DURATION;
            const t = local <= 0 ? 0 : local >= 1 ? 1 : local;
            if (t < 1) settled = false;
            const eased = 1 - Math.pow(1 - t, 3);
            bars[i] = fromRef.current[i] + (toRef.current[i] - fromRef.current[i]) * eased;
          }
          draw();
          if (settled) {
            barsRef.current = [...toRef.current];
            draw();
            animRef.current = 0;
            return;
          }
          animRef.current = requestAnimationFrame(tick);
        };
        animRef.current = requestAnimationFrame(tick);
      }
    }

    // Repaint on resize; the playhead repaints itself a few times per second.
    const observer = new ResizeObserver(() => drawRef.current());
    observer.observe(canvas);
    return () => {
      if (animRef.current) cancelAnimationFrame(animRef.current);
      animRef.current = 0;
      observer.disconnect();
    };
  }, [peaks]);

  useEffect(() => {
    const target = Math.max(0, Math.min(1, progress));
    const current = shownRef.current;
    const still =
      document.documentElement.dataset.motion === "reduced" ||
      (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false);

    if (playAnim.current) {
      // Keep easing toward the newest value instead of restarting the glide.
      playTarget.current = target;
      return;
    }

    const bigJump = Math.abs(target - current) > 0.12;
    const recentSeek = performance.now() - lastSeek.current < 600;
    if (!bigJump || recentSeek || still) {
      shownRef.current = target;
      drawRef.current();
      return;
    }

    // A track change resets the position: let the playhead sweep back to the
    // start instead of teleporting there.
    playFrom.current = current;
    playTarget.current = target;
    playStarted.current = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - playStarted.current) / 380);
      const eased = 1 - Math.pow(1 - t, 3);
      shownRef.current = playFrom.current + (playTarget.current - playFrom.current) * eased;
      drawRef.current();
      if (t >= 1) {
        shownRef.current = playTarget.current;
        drawRef.current();
        playAnim.current = 0;
        return;
      }
      playAnim.current = requestAnimationFrame(tick);
    };
    playAnim.current = requestAnimationFrame(tick);
  }, [progress]);

  useEffect(
    () => () => {
      if (playAnim.current) cancelAnimationFrame(playAnim.current);
      playAnim.current = 0;
    },
    [],
  );

  const fractionFrom = (clientX: number) => {
    const canvas = ref.current;
    if (!canvas) return 0;
    const rect = canvas.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  return (
    <div
      className="seek"
      role="slider"
      aria-label="Позиция трека"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress * 100)}
      tabIndex={disabled ? -1 : 0}
      onPointerDown={(e) => {
        if (disabled) return;
        dragging.current = true;
        lastSeek.current = performance.now();
        e.currentTarget.setPointerCapture(e.pointerId);
        onSeek(fractionFrom(e.clientX));
      }}
      onPointerMove={(e) => {
        if (!dragging.current || disabled) return;
        lastSeek.current = performance.now();
        onSeek(fractionFrom(e.clientX));
      }}
      onPointerUp={(e) => {
        dragging.current = false;
        lastSeek.current = performance.now();
        e.currentTarget.releasePointerCapture?.(e.pointerId);
      }}
      onKeyDown={(e) => {
        if (disabled) return;
        lastSeek.current = performance.now();
        if (e.key === "ArrowRight") onSeek(Math.min(1, progress + 0.02));
        if (e.key === "ArrowLeft") onSeek(Math.max(0, progress - 0.02));
      }}
    >
      <canvas ref={ref} />
    </div>
  );
}
