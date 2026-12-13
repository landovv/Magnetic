import { CoverArt, compositionFor, paletteFor } from "./CoverArt";
import type { Composition, PaletteId } from "../data/library";

type Props = {
  seed: string;
  /** when present, a real thumbnail image is shown instead of the generated sleeve */
  thumb?: string;
  palette?: PaletteId;
  composition?: Composition;
  caption?: string;
  detail?: boolean;
  className?: string;
};

/** One cover for every surface: a generated sleeve, or a real thumbnail when the
 *  track came from an imported YouTube playlist. */
export function Cover({ seed, thumb, palette, composition, caption, detail = true, className }: Props) {
  if (thumb) {
    return (
      <img
        className={`cover-img${className ? ` ${className}` : ""}`}
        src={thumb}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={(event) => {
          const img = event.currentTarget;
          // YouTube does not have a maxres still for every video; step down.
          if (img.src.includes("/maxresdefault.jpg")) {
            img.src = img.src.replace("/maxresdefault.jpg", "/hqdefault.jpg");
            return;
          }
          // SoundCloud не гарантирует наличие конкретного размера обложки, поэтому
          // плавно спускаемся: исходник -> 500px -> 300px -> 100px.
          const steps: [string, string][] = [
            ["original", "t500x500"],
            ["t500x500", "t300x300"],
            ["t300x300", "large"],
          ];
          for (const [from, to] of steps) {
            if (img.src.includes(`-${from}.`)) {
              img.src = img.src.replace(`-${from}.`, `-${to}.`);
              return;
            }
          }
        }}
      />
    );
  }
  return (
    <CoverArt
      seed={seed}
      palette={palette ?? paletteFor(seed)}
      composition={composition ?? compositionFor(seed)}
      caption={caption}
      detail={detail}
      className={className}
    />
  );
}
