import { memo } from "react";
import { Heart } from "lucide-react";
import type { PlayInfo } from "../data/registry";
import { Cover } from "./Cover";
import { smallThumb } from "../lib/thumbs";
import { usePlayer } from "../store/player";
import { useLibrary } from "../store/library";
import { formatTime } from "../lib/format";

type Props = {
  info: PlayInfo;
  index: number;
  contextIds?: string[];
  contextLabel?: string;
  showAlbum?: boolean;
  showArt?: boolean;
};

function TrackRowInner({ info, index, contextIds, contextLabel, showAlbum = true, showArt = true }: Props) {
  const currentId = usePlayer((s) => s.queue[s.index]);
  const playing = usePlayer((s) => s.playing);
  const playTrack = usePlayer((s) => s.playTrack);
  const liked = useLibrary((s) => s.liked.includes(info.id));
  const toggleLike = useLibrary((s) => s.toggleLike);

  const isCurrent = currentId === info.id;
  const play = () => playTrack(info.id, contextIds, contextLabel);

  return (
    <div
      className={`row${isCurrent ? " is-current" : ""}${!showAlbum ? " row--noalbum" : ""}`}
      onDoubleClick={play}
      aria-current={isCurrent || undefined}
    >
      <div className="row__lead">
        {isCurrent && playing ? (
          <span className="weq" aria-label="Играет">
            <span />
            <span />
            <span />
          </span>
        ) : (
          <button className="row__play" aria-label={`Играть ${info.title}`} onClick={play}>
            {index + 1}
          </button>
        )}
      </div>

      <div className="row__main">
        {showArt && (
          <div className="row__thumb">
            <Cover seed={info.id} thumb={smallThumb(info.thumb)} detail={false} />
          </div>
        )}
        <div className="row__text">
          <div className="row__title" title={info.title}>
            {info.title}
          </div>
          <span className="row__artist">{info.artist}</span>
        </div>
      </div>

      {showAlbum && (
        <span className="row__album row__album--plain" title={info.albumTitle}>
          {info.albumTitle}
        </span>
      )}

      <div className="row__dur mono">{info.duration ? formatTime(info.duration) : "—"}</div>

      <div className="row__actions">
        <button
          className={`iconbtn row__like${liked ? " is-on like-on" : ""}`}
          aria-label={liked ? "Убрать из любимых" : "В любимые"}
          aria-pressed={liked}
          onClick={(e) => {
            e.stopPropagation();
            toggleLike(info.id);
          }}
        >
          <Heart size={16} fill={liked ? "currentColor" : "none"} />
        </button>
      </div>
    </div>
  );
}

/** Rows only re-render when their own props change; the player ticking position
 *  or another row becoming current must not re-render the whole list. */
export const TrackRow = memo(TrackRowInner);