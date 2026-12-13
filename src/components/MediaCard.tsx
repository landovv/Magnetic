import { Play, Pause } from "lucide-react";
import type { Composition, PaletteId } from "../data/library";
import { Cover } from "./Cover";

type Props = {
  title: string;
  subtitle: string;
  seed: string;
  palette: PaletteId;
  composition: Composition;
  thumb?: string;
  round?: boolean;
  onOpen: () => void;
  onPlay?: () => void;
  isPlaying?: boolean;
};

export function MediaCard({ title, subtitle, seed, palette, composition, thumb, round, onOpen, onPlay, isPlaying }: Props) {
  return (
    <div className={`card${round ? " card--round" : ""}`}>
      <div
        className="card__cover"
        role="button"
        tabIndex={0}
        aria-label={`Открыть ${title}`}
        onClick={onOpen}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onOpen();
          }
        }}
      >
        <Cover seed={seed} thumb={thumb} palette={palette} composition={composition} detail={false} />
        {onPlay && (
          <button
            className={`card__play playbtn${isPlaying ? " is-on" : ""}`}
            aria-label={isPlaying ? `Пауза: ${title}` : `Играть: ${title}`}
            onClick={(e) => {
              e.stopPropagation();
              onPlay();
            }}
          >
            {isPlaying ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
          </button>
        )}
      </div>
      <div
        className="card__text"
        role="button"
        tabIndex={-1}
        title={title}
        onClick={onOpen}
      >
        <span className="card__title">{title}</span>
        <span className="card__meta">{subtitle}</span>
      </div>
    </div>
  );
}
