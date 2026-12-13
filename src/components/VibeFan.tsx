import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import { createPortal } from "react-dom";
import { VIBES, VIBE_ORDER, type Vibe } from "../lib/vibe";

type Props = {
  open: boolean;
  active: Vibe;
  /** the button the fan unfolds from */
  anchor: HTMLElement | null;
  onPick: (vibe: Vibe) => void;
};

/** gap from the button's right edge to the labels, vertical step, edge insets */
const GAP_X = 86;
const SPACING = 40;
const ARROW_GAP = 16;
const INSET = 9;

export function VibeFan({ open, active, anchor, onPick }: Props) {
  const [rect, setRect] = useState<{ right: number; cy: number; top: number; height: number } | null>(
    null,
  );
  const [mounted, setMounted] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [hover, setHover] = useState<Vibe | null>(null);

  // Track the anchor's viewport position, so the fixed fan follows the button.
  useLayoutEffect(() => {
    if (!anchor) return;
    const measure = () => {
      const r = anchor.getBoundingClientRect();
      setRect({ right: r.right, cy: r.top + r.height / 2, top: r.top, height: r.height });
    };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [anchor]);

  // Mount on open and unmount after the collapse transition, so it animates both ways.
  useEffect(() => {
    if (open) {
      setMounted(true);
      const id = requestAnimationFrame(() => setExpanded(true));
      return () => cancelAnimationFrame(id);
    }
    setExpanded(false);
    const timer = window.setTimeout(() => setMounted(false), 280);
    return () => window.clearTimeout(timer);
  }, [open]);

  const geometry = useMemo(() => {
    if (!rect) return null;
    const n = VIBE_ORDER.length;
    const mid = (n - 1) / 2;
    const sx = rect.right;
    const labelX = rect.right + GAP_X;
    const ex = labelX - ARROW_GAP;
    // leaf the button edge at four separate points, inset from the rounded ends
    const usable = Math.max(0, rect.height - INSET * 2);
    // gentle horizontal tangents at both ends: middle lines stay almost straight,
    // the top and bottom ones bow out and level off as they reach the labels
    const handle = Math.max(16, (ex - sx) * 0.5);
    return VIBE_ORDER.map((id, i) => {
      const startY = rect.top + INSET + (n > 1 ? (usable * i) / (n - 1) : 0);
      const y = rect.cy + (i - mid) * SPACING;
      return {
        id,
        labelX,
        y,
        path: `M ${sx} ${startY} C ${sx + handle} ${startY} ${ex - handle} ${y} ${ex} ${y}`,
      };
    });
  }, [rect]);

  if (!mounted || !geometry) return null;

  return createPortal(
    <div className={"vfan" + (expanded ? " is-open" : "")}>
      <svg className="vfan__svg">
        {geometry.map((g, i) => (
          <g
            key={g.id}
            className={
              "vfan__arrow" +
              (g.id === active ? " is-active" : "") +
              (hover === g.id ? " is-hover" : "")
            }
            style={{ "--d": `${i * 45}ms` } as CSSProperties}
          >
            <path className="vfan__line" d={g.path} pathLength={1} />
          </g>
        ))}
      </svg>
      {geometry.map((g, i) => (
        <button
          key={g.id}
          type="button"
          className={"vfan__item" + (g.id === active ? " is-active" : "")}
          style={{ left: g.labelX, top: g.y, "--d": `${i * 45}ms` } as CSSProperties}
          onMouseEnter={() => setHover(g.id)}
          onMouseLeave={() => setHover((h) => (h === g.id ? null : h))}
          onClick={() => onPick(g.id)}
        >
          {VIBES[g.id].label}
        </button>
      ))}
    </div>,
    document.body,
  );
}
