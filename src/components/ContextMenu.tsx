import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { useMenu } from "../store/menu";

export function ContextMenu() {
  const { open, x, y, entries, hide } = useMenu();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });

  useLayoutEffect(() => {
    if (!open) return;
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const nx = Math.min(x, window.innerWidth - rect.width - 8);
    const ny = Math.min(y, window.innerHeight - rect.height - 8);
    setPos({ x: Math.max(8, nx), y: Math.max(8, ny) });
  }, [open, x, y, entries]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) hide();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", hide);
    };
  }, [open, hide]);

  if (!open) return null;

  return (
    <div className="menu" ref={ref} style={{ left: pos.x, top: pos.y }} role="menu">
      {entries.map((entry, i) => {
        if (entry.kind === "sep") return <div className="menu__sep" key={i} />;
        if (entry.kind === "label")
          return (
            <div className="menu__label" key={i}>
              {entry.label}
            </div>
          );
        const rich = Boolean(entry.hint);
        return (
          <button
            key={i}
            className={`menu__item${rich ? " menu__item--rich" : ""}${entry.active ? " is-active" : ""}`}
            role="menuitem"
            style={entry.danger ? { color: "var(--negative)" } : undefined}
            onClick={() => {
              entry.onSelect();
              hide();
            }}
          >
            {entry.icon}
            {rich ? (
              <span className="menu__item-text">
                <span className="menu__item-label">{entry.label}</span>
                <span className="menu__item-hint">{entry.hint}</span>
              </span>
            ) : (
              entry.label
            )}
            {entry.active && <Check className="menu__item-check" size={16} />}
          </button>
        );
      })}
    </div>
  );
}
