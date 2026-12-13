import { useRef } from "react";

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="seg" role="tablist">
      {options.map((option) => (
        <button
          key={String(option.value)}
          role="tab"
          aria-selected={option.value === value}
          className={`seg__opt${option.value === value ? " is-on" : ""}`}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      className={`switch${checked ? " is-on" : ""}`}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
    >
      <span className="switch__knob" />
    </button>
  );
}

export function Slider({
  value,
  min,
  max,
  step = 1,
  onChange,
  format,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  format?: (value: number) => string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const frac = (value - min) / (max - min);

  const from = (clientX: number) => {
    const el = ref.current;
    if (!el) return value;
    const rect = el.getBoundingClientRect();
    const f = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.round((min + f * (max - min)) / step) * step;
  };

  return (
    <div className="slider-wrap">
      <div
        className="slider"
        ref={ref}
        role="slider"
        tabIndex={0}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        onPointerDown={(e) => {
          dragging.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          onChange(from(e.clientX));
        }}
        onPointerMove={(e) => {
          if (dragging.current) onChange(from(e.clientX));
        }}
        onPointerUp={(e) => {
          dragging.current = false;
          e.currentTarget.releasePointerCapture?.(e.pointerId);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") onChange(Math.min(max, value + step));
          if (e.key === "ArrowLeft") onChange(Math.max(min, value - step));
        }}
      >
        <div className="slider__bg" />
        <div className="slider__fill" style={{ width: `${frac * 100}%` }} />
        <div className="slider__knob" style={{ left: `${frac * 100}%` }} />
      </div>
      {format && <span className="slider__val mono">{format(value)}</span>}
    </div>
  );
}

export function Swatches({
  value,
  onChange,
  colors,
}: {
  value: string;
  onChange: (value: string) => void;
  colors: { id: string; name: string; value: string }[];
}) {
  return (
    <div className="swatches">
      {colors.map((color) => (
        <button
          key={color.id}
          className={`swatch${value.toLowerCase() === color.value.toLowerCase() ? " is-on" : ""}`}
          title={color.name}
          aria-label={color.name}
          aria-pressed={value.toLowerCase() === color.value.toLowerCase()}
          style={{ background: color.value }}
          onClick={() => onChange(color.value)}
        />
      ))}
      <label className="swatch swatch--custom" title="Свой цвет">
        <input type="color" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Свой цвет" />
      </label>
    </div>
  );
}

const EQ_MIN = -12;
const EQ_MAX = 12;
/** Fader geometry, in px. The CSS uses the same track height and cap height, and
 *  the track height is also set inline, so the numbers can never drift apart. */
const EQ_TRACK_H = 150;
const EQ_CAP_H = 16;

export function EqBand({ freq, value, onChange }: { freq: number; value: number; onChange: (v: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const frac = (value - EQ_MIN) / (EQ_MAX - EQ_MIN);

  // The cap centre travels between the two inner edges of the plate, so the cap
  // always stays inside the groove. Distance is measured from the bottom.
  const usable = EQ_TRACK_H - EQ_CAP_H;
  const capCenter = EQ_CAP_H / 2 + frac * usable;
  // The 0 dB line sits at the middle; the bar always spans centre ⇄ cap.
  const mid = EQ_TRACK_H / 2;
  const fillBottom = Math.min(capCenter, mid);
  const fillHeight = Math.abs(capCenter - mid);

  const from = (clientY: number) => {
    const el = ref.current;
    if (!el) return value;
    const rect = el.getBoundingClientRect();
    const offset = clientY - rect.top - EQ_CAP_H / 2;
    const f = 1 - Math.max(0, Math.min(1, offset / (rect.height - EQ_CAP_H)));
    return Math.round((EQ_MIN + f * (EQ_MAX - EQ_MIN)) * 2) / 2;
  };

  const label = freq >= 1000 ? `${freq / 1000}к` : String(freq);

  return (
    <div className="eq__band">
      <div
        className="eq__track"
        ref={ref}
        style={{ height: EQ_TRACK_H }}
        role="slider"
        tabIndex={0}
        aria-label={`${freq} Гц`}
        aria-valuemin={EQ_MIN}
        aria-valuemax={EQ_MAX}
        aria-valuenow={value}
        aria-valuetext={`${value > 0 ? "+" : ""}${value} дБ`}
        onPointerDown={(e) => {
          dragging.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          onChange(from(e.clientY));
        }}
        onPointerMove={(e) => {
          if (dragging.current) onChange(from(e.clientY));
        }}
        onPointerUp={(e) => {
          dragging.current = false;
          e.currentTarget.releasePointerCapture?.(e.pointerId);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp") onChange(Math.min(EQ_MAX, value + 1));
          if (e.key === "ArrowDown") onChange(Math.max(EQ_MIN, value - 1));
        }}
        onDoubleClick={() => onChange(0)}
      >
        <span className="eq__groove" aria-hidden />
        <span className="eq__fill" style={{ bottom: fillBottom, height: fillHeight }} aria-hidden />
        <span className="eq__cap" style={{ bottom: capCenter - EQ_CAP_H / 2 }} aria-hidden />
      </div>
      <span className="eq__freq mono">{label}</span>
    </div>
  );
}
