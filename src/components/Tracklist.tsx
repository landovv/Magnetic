import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getPlayInfo, type PlayInfo } from "../data/registry";
import { useSettings } from "../store/settings";
import { TrackRow } from "./TrackRow";

type Props = {
  ids: string[];
  contextLabel?: string;
  showAlbum?: boolean;
  showArt?: boolean;
};

/** Rows kept mounted above and below the viewport so a fast scroll never shows
 *  an empty strip while the next window renders. */
const OVERSCAN = 10;
/** The window advances in chunks, not one row at a time: a wheel scroll crosses
 *  a row boundary almost every frame, and re-rendering the slice that often is
 *  what makes a long list feel like 30 fps. */
const WINDOW_STEP = 5;

function findScroller(el: HTMLElement | null): HTMLElement | null {
  for (let node = el?.parentElement ?? null; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if (overflow === "auto" || overflow === "scroll") return node;
  }
  return null;
}

function TracklistInner({ ids, contextLabel, showAlbum = true, showArt = true }: Props) {
  const list = useMemo(
    () => ids.map((id) => getPlayInfo(id)).filter((info): info is PlayInfo => Boolean(info)),
    [ids],
  );

  const bodyRef = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState({ start: 0, end: 0 });
  const [rowH, setRowH] = useState(52);
  /** Density changes the row height, so the window has to be re-measured. */
  const density = useSettings((s) => s.density);

  // Only the rows in view are mounted. A playlist with thousands of tracks would
  // otherwise build every row up front, and every player tick would run each
  // row's store subscription — that is what made the whole interface stutter.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const scroller = findScroller(body);
    if (!scroller) {
      setRange({ start: 0, end: list.length });
      return;
    }

    let frame = 0;
    const height = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--row-h")) || 52;
    setRowH(height);

    const measure = () => {
      frame = 0;
      const bodyTop =
        body.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      const viewTop = scroller.scrollTop - bodyTop;
      const rawStart = Math.max(0, Math.floor(viewTop / height) - OVERSCAN);
      const start = Math.floor(rawStart / WINDOW_STEP) * WINDOW_STEP;
      const visible = Math.ceil(scroller.clientHeight / height);
      const end = Math.min(list.length, start + visible + OVERSCAN * 2);
      setRange((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
    };

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };

    // Hover highlights are great on a resting row and expensive while the rows
    // fly under the pointer: switch them off until the scroll settles.
    let idle = 0;
    const onScroll = () => {
      body.classList.add("is-scrolling");
      window.clearTimeout(idle);
      idle = window.setTimeout(() => body.classList.remove("is-scrolling"), 160);
      schedule();
    };

    measure();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(body);
    observer.observe(scroller);
    window.addEventListener("resize", schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.clearTimeout(idle);
      scroller.removeEventListener("scroll", onScroll);
      observer.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [list, density]);

  if (!list.length) return null;

  const start = Math.min(range.start, Math.max(0, list.length - 1));
  const end = Math.min(Math.max(range.end, start + 1), list.length);

  return (
    <div className="rows">
      <div className={`rows__head${!showAlbum ? " rows__head--noalbum" : ""}`}>
        <span>#</span>
        <span>Название</span>
        {showAlbum && <span>Плейлист</span>}
        <span className="col-dur">Время</span>
        <span />
      </div>
      <div ref={bodyRef} className="rows__body" style={{ height: list.length * rowH, position: "relative", flex: "none" }}>
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            transform: `translateY(${start * rowH}px)`,
          }}
        >
          {list.slice(start, end).map((info, i) => (
            <TrackRow
              key={`${info.id}-${start + i}`}
              info={info}
              index={start + i}
              contextIds={ids}
              contextLabel={contextLabel}
              showAlbum={showAlbum}
              showArt={showArt}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export const Tracklist = memo(TracklistInner);