import type { Composition, PaletteId } from "../data/library";
import { palettes } from "../lib/palettes";

function hash(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Deterministic pseudo-random sequence from a seed, in 0..1. */
function seq(seed: string) {
  let s = hash(seed) || 1;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function wavePath(y: number, amp: number, rnd: () => number): string {
  const points: string[] = [];
  for (let x = 8; x <= 92; x += 7) {
    const yy = y + Math.sin((x / 84) * Math.PI * 2.4) * amp * (0.6 + rnd() * 0.8);
    points.push(`${x} ${yy.toFixed(1)}`);
  }
  return `M ${points.join(" L ")}`;
}

type Props = {
  seed: string;
  palette: PaletteId;
  composition: Composition;
  /** small catalog line printed on the sleeve */
  caption?: string;
  detail?: boolean;
  className?: string;
};

export function CoverArt({ seed, palette, composition, caption, detail = true, className }: Props) {
  const p = palettes[palette];
  const rnd = seq(seed);
  const aria = caption ? `Обложка: ${caption}` : "Обложка";

  return (
    <svg viewBox="0 0 100 100" className={className} role="img" aria-label={aria} preserveAspectRatio="xMidYMid slice">
      <rect width="100" height="100" fill={p.base} />
      {composition === "grooves" && (
        <g>
          <circle cx="50" cy="52" r="30" fill="none" stroke={p.glow} strokeWidth="10" opacity="0.5" />
          {[30, 25, 20, 15, 10].map((r) => (
            <circle key={r} cx="50" cy="52" r={r} fill="none" stroke={p.ink} strokeWidth="0.5" opacity="0.4" />
          ))}
          <circle cx="50" cy="52" r="6.5" fill={p.accent} />
          <circle cx="50" cy="52" r="1.6" fill={p.base} />
        </g>
      )}
      {composition === "horizon" && (
        <g>
          <rect y="62" width="100" height="38" fill={p.glow} opacity="0.6" />
          <circle cx="50" cy="50" r="16" fill={p.accent} />
          <line x1="14" y1="62" x2="86" y2="62" stroke={p.ink} strokeWidth="0.8" />
          <line x1="22" y1="70" x2="78" y2="70" stroke={p.ink} strokeWidth="0.5" opacity="0.6" />
          <line x1="30" y1="77" x2="70" y2="77" stroke={p.ink} strokeWidth="0.5" opacity="0.4" />
        </g>
      )}
      {composition === "arcs" && (
        <g fill="none">
          <path d="M14 72 A36 36 0 0 1 86 72" stroke={p.accent} strokeWidth="1.6" />
          <path d="M24 72 A26 26 0 0 1 76 72" stroke={p.ink} strokeWidth="0.7" opacity="0.7" />
          <path d="M34 72 A16 16 0 0 1 66 72" stroke={p.ink} strokeWidth="0.7" opacity="0.5" />
          <line x1="10" y1="72" x2="90" y2="72" stroke={p.ink} strokeWidth="0.6" opacity="0.5" />
        </g>
      )}
      {composition === "bars" && (
        <g>
          {Array.from({ length: 9 }).map((_, i) => {
            const h = 16 + rnd() * 58;
            const accent = i === 4;
            return (
              <rect
                key={i}
                x={16 + i * 8}
                y={86 - h}
                width="5"
                height={h}
                rx="1"
                fill={accent ? p.accent : p.ink}
                opacity={accent ? 1 : 0.55}
              />
            );
          })}
        </g>
      )}
      {composition === "field" && (
        <g fill="none" stroke={p.ink} strokeWidth="0.6" opacity="0.55">
          {Array.from({ length: 7 }).map((_, i) => (
            <path key={i} d={wavePath(24 + i * 9, 3.2, rnd)} />
          ))}
          <circle cx="50" cy="50" r="3" fill={p.accent} stroke="none" />
        </g>
      )}
      {composition === "eclipse" && (
        <g>
          <circle cx="54" cy="48" r="30" fill={p.glow} opacity="0.55" />
          <circle cx="54" cy="48" r="26" fill={p.accent} />
          <circle cx="40" cy="40" r="26" fill={p.base} />
          <circle cx="54" cy="48" r="31" fill="none" stroke={p.ink} strokeWidth="0.5" opacity="0.4" />
        </g>
      )}
      {detail && caption && (
        <text
          x="14"
          y="92"
          fill={p.ink}
          fontFamily="'IBM Plex Mono', monospace"
          fontSize="5"
          letterSpacing="0.9"
          opacity="0.7"
        >
          {caption.toUpperCase()}
        </text>
      )}
      <rect x="0.5" y="0.5" width="99" height="99" fill="none" stroke="rgba(255,255,255,0.06)" />
    </svg>
  );
}

export const compositionFor = (seed: string): Composition => {
  const list: Composition[] = ["grooves", "horizon", "arcs", "bars", "field", "eclipse"];
  return list[hash(seed) % list.length];
};

export const paletteFor = (seed: string): PaletteId => {
  const list: PaletteId[] = ["ember", "teal", "rust", "sage", "night", "sand", "clay"];
  return list[hash(seed + "p") % list.length];
};
