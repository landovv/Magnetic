import { registerYandexExtra } from "../data/registry";
import { useLibrary } from "../store/library";
import { useSettings } from "../store/settings";
import { inTauri, yandexWave } from "./tauri";

/** Track ids already handed to the wave this app session. Excluding them keeps
 *  the station from re-serving the same handful of tracks on every refill or
 *  restart, so the wave never feels like a shuffle of one set. */
const waveSeen = new Set<string>();

/** Only the recent slice is excluded: enough to avoid replaying the last
 *  session's set on reopen, without starving the station of its catalogue. */
const WAVE_SEEN_LIMIT = 300;

let seedCursor = 0;

/** The raw Yandex ids the wave has already played, for persistence. */
export function getWaveSeen(): string[] {
  return [...waveSeen];
}

/** Restores the previously played wave ids so a fresh launch doesn't replay
 *  the same tracks again. */
export function hydrateWaveSeen(ids: string[] | undefined): void {
  if (!ids?.length) return;
  for (const id of ids) waveSeen.add(String(id));
  trimWaveSeen();
}

function trimWaveSeen(): void {
  if (waveSeen.size <= WAVE_SEEN_LIMIT) return;
  for (const id of waveSeen) {
    if (waveSeen.size <= WAVE_SEEN_LIMIT) break;
    waveSeen.delete(id);
  }
}

/** Familiar Yandex tracks to start a radio from once the personal station runs
 *  dry — still recommendations, just seeded from music the listener engaged
 *  with rather than re-playing it. */
function familiarSeeds(): string[] {
  const lib = useLibrary.getState();
  const pool = new Set<string>();
  const add = (ids: string[]) => {
    for (const id of ids) if (id.startsWith("ya:")) pool.add(id.slice(3));
  };
  add(lib.liked);
  add(lib.recentTracks);
  return [...pool];
}

/** Pulls My Wave from Yandex and makes its tracks playable. Resolves to `null`
 *  when Yandex is unavailable (signed out, offline), and to an empty array when
 *  even a fresh seed radio had nothing new — callers treat those differently
 *  (fallback to local radio vs. "try again shortly"). */
export async function fetchYandexWave(seed?: string, batches?: number): Promise<string[] | null> {
  if (!inTauri) return null;
  const run = async (start?: string) => {
    const tracks = await yandexWave(
      start,
      start ? undefined : useSettings.getState().waveDiversity,
      batches,
      [...waveSeen],
    );
    if (!tracks) return null;
    registerYandexExtra(tracks);
    // waveSeen keeps the raw Yandex ids (what the backend compares against).
    for (const track of tracks) waveSeen.add(String(track.id));
    trimWaveSeen();
    return tracks.map((track) => `ya:${track.id}`);
  };
  try {
    const ids = await run(seed);
    if (ids === null || ids.length || seed) return ids;
    // The personal station is exhausted for now: rotate radios around familiar
    // tracks instead of repeating what was already played.
    const pool = familiarSeeds();
    for (let attempt = 0; attempt < 3 && pool.length; attempt++) {
      const next = pool[seedCursor % pool.length];
      seedCursor += 1;
      const nextIds = await run(next);
      if (nextIds === null) return null;
      if (nextIds.length) return nextIds;
    }
    return [];
  } catch {
    return null;
  }
}