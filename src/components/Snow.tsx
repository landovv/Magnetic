import { useMemo, type CSSProperties } from "react";
import { useSettings } from "../store/settings";

type Flake = {
  left: number;
  size: number;
  duration: number;
  delay: number;
  drift: number;
  opacity: number;
};

/** A quiet field of tiny dots falling over the whole player. It is purely
 *  decorative: no pointer events, and it disappears when motion is reduced. */
export function Snow() {
  const snow = useSettings((s) => s.snow);
  const reduceMotion = useSettings((s) => s.reduceMotion);

  const flakes = useMemo<Flake[]>(() => {
    const area = window.innerWidth * window.innerHeight;
    const count = Math.round(Math.min(100, Math.max(44, area / 23000)));
    return Array.from({ length: count }, () => {
      const duration = 14 + Math.random() * 16;
      return {
        left: 1 + Math.random() * 98,
        size: 1.4 + Math.random() * 1.2,
        duration,
        delay: Math.random() * duration,
        drift: (Math.random() - 0.5) * 60,
        opacity: 0.34 + Math.random() * 0.36,
      };
    });
  }, []);

  if (!snow || reduceMotion) return null;

  return (
    <div className="snow" aria-hidden>
      {flakes.map((flake, index) => (
        <span
          key={index}
          className="snow__dot"
          style={
            {
              left: `${flake.left}%`,
              width: flake.size,
              height: flake.size,
              opacity: flake.opacity,
              animationDuration: `${flake.duration}s`,
              animationDelay: `-${flake.delay}s`,
              "--drift": `${flake.drift}px`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}
