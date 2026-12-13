import { useEffect, useState } from "react";
import { Search as SearchIcon } from "lucide-react";
import { MediaCard } from "../components/MediaCard";
import { Tracklist } from "../components/Tracklist";
import { compositionFor, paletteFor } from "../components/CoverArt";
import {
  allEntries,
  isLibraryTrack,
  registerSoundcloudExtra,
  registerVkExtra,
  registerYandexExtra,
} from "../data/registry";
import { useLibrary } from "../store/library";
import { usePlayer } from "../store/player";
import { useSearch } from "../store/search";
import { useNav } from "../store/nav";
import { useSettings } from "../store/settings";
import { pluralRu } from "../lib/format";
import { mediumThumb } from "../lib/thumbs";
import {
  inTauri,
  soundcloudSearch,
  vkSearch,
  yandexSearch,
  type SoundCloudTrack,
  type VkTrack,
  type YandexTrack,
} from "../lib/tauri";

type PlaylistHit = {
  id: string;
  title: string;
  subtitle: string;
  thumb?: string;
  ids: string[];
};

/** One catalogue (VK, SoundCloud, Yandex) rendered as its own section. */
function CatalogSection({
  title,
  ids,
  busy,
  query,
}: {
  title: string;
  ids: string[];
  busy: boolean;
  query: string;
}) {
  if (ids.length === 0) return null;
  return (
    <section className="section">
      <div className="section__head">
        <h2 className="section__title">{title}</h2>
        <span className="section__sub">
          {busy ? "ищем…" : `${ids.length} ${pluralRu(ids.length, "трек", "трека", "треков")}`}
        </span>
      </div>
      <Tracklist ids={ids} contextLabel={`Поиск: ${query}`} />
    </section>
  );
}

export function SearchView() {
  const query = useSearch((s) => s.query);
  const setQuery = useSearch((s) => s.setQuery);
  const go = useNav((s) => s.go);
  const playFrom = usePlayer((s) => s.playFrom);
  const userPlaylists = useLibrary((s) => s.userPlaylists);
  const youtubePlaylists = useLibrary((s) => s.youtubePlaylists);
  const vkPlaylists = useLibrary((s) => s.vkPlaylists);
  const yandexPlaylists = useLibrary((s) => s.yandexPlaylists);
  const vkToken = useSettings((s) => s.vkToken);
  const vkUserAgent = useSettings((s) => s.vkUserAgent);

  const [yaResults, setYaResults] = useState<YandexTrack[]>([]);
  const [scResults, setScResults] = useState<SoundCloudTrack[]>([]);
  const [vkResults, setVkResults] = useState<VkTrack[]>([]);
  const [busy, setBusy] = useState(false);

  const q = query.trim().toLowerCase();
  const has = (value: string) => value.toLowerCase().includes(q);

  // Global search across every streaming platform except YouTube: Yandex,
  // SoundCloud (no sign-in) and VK (needs the saved token). Debounced so typing
  // doesn't hammer the catalogues.
  useEffect(() => {
    const term = query.trim();
    if (!inTauri || term.length < 2) {
      setYaResults([]);
      setScResults([]);
      setVkResults([]);
      setBusy(false);
      return;
    }
    let cancelled = false;
    setBusy(true);
    const handle = window.setTimeout(() => {
      void (async () => {
        const [ya, sc, vk] = await Promise.allSettled([
          yandexSearch(term),
          soundcloudSearch(term),
          vkToken ? vkSearch(term, vkToken, vkUserAgent || undefined) : Promise.resolve<VkTrack[]>([]),
        ]);
        if (cancelled) return;
        if (ya.status === "fulfilled") {
          registerYandexExtra(ya.value);
          setYaResults(ya.value);
        } else {
          setYaResults([]);
        }
        if (sc.status === "fulfilled") {
          registerSoundcloudExtra(sc.value);
          setScResults(sc.value);
        } else {
          setScResults([]);
        }
        if (vk.status === "fulfilled") {
          registerVkExtra(vk.value);
          setVkResults(vk.value);
        } else {
          setVkResults([]);
        }
        setBusy(false);
      })();
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [query, vkToken, vkUserAgent]);

  // Direct artist/title matches float to the top, so an artist search shows the
  // artist before loosely related tracks.
  const byRelevance = <T extends { title: string; artist: string }>(items: T[]) => {
    const rank = (item: T) => {
      const title = item.title.toLowerCase();
      const artist = item.artist.toLowerCase();
      if (artist.startsWith(q) || title.startsWith(q)) return 0;
      if (artist.includes(q) || title.includes(q)) return 1;
      return 2;
    };
    return [...items].sort((a, b) => rank(a) - rank(b));
  };

  // Library-only hits; catalogue results from each platform are shown separately.
  const trackHits = q
    ? allEntries().filter(
        (t) => isLibraryTrack(t.id) && (has(t.title) || has(t.artist) || has(t.albumTitle ?? "")),
      )
    : [];
  const scHits = q ? byRelevance(scResults).filter((t) => !isLibraryTrack(`sc:${t.id}`)) : [];
  const vkHits = q ? byRelevance(vkResults).filter((t) => !isLibraryTrack(`vk:${t.owner_id}_${t.id}`)) : [];
  const yaHits = q ? byRelevance(yaResults).filter((t) => !isLibraryTrack(`ya:${t.id}`)) : [];

  const playlistHits: PlaylistHit[] = q
    ? [
        ...userPlaylists
          .filter((p) => has(p.title))
          .map((p) => ({
            id: p.id,
            title: p.title,
            subtitle: `${p.trackIds.length} ${pluralRu(p.trackIds.length, "трек", "трека", "треков")}`,
            ids: p.trackIds,
          })),
        ...youtubePlaylists
          .filter((p) => has(p.title) || has(p.uploader))
          .map((p) => ({
            id: p.id,
            title: p.title,
            subtitle: `YouTube · ${p.tracks.length} ${pluralRu(p.tracks.length, "трек", "трека", "треков")}`,
            thumb: p.tracks[0]?.thumb,
            ids: p.tracks.map((t) => `yt:${t.id}`),
          })),
        ...vkPlaylists
          .filter((p) => has(p.title))
          .map((p) => ({
            id: p.id,
            title: p.title,
            subtitle: `VK · ${p.tracks.length} ${pluralRu(p.tracks.length, "трек", "трека", "треков")}`,
            thumb: p.cover ?? p.tracks[0]?.thumb,
            ids: p.tracks.map((t) => `vk:${t.owner_id}_${t.id}`),
          })),
        ...yandexPlaylists
          .filter((p) => has(p.title) || has(p.owner))
          .map((p) => ({
            id: p.id,
            title: p.title,
            subtitle: `Яндекс Музыка · ${p.tracks.length} ${pluralRu(p.tracks.length, "трек", "трека", "треков")}`,
            thumb: p.tracks[0]?.thumb,
            ids: p.tracks.map((t) => `ya:${t.id}`),
          })),
      ]
    : [];

  const total = trackHits.length + playlistHits.length + scHits.length + vkHits.length + yaHits.length;

  return (
    <div className="view__inner">
      <label className="searchbar">
        <SearchIcon />
        <input
          type="search"
          autoFocus
          placeholder="Треки, исполнители, плейлисты"
          aria-label="Поиск"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>

      {!q ? (
        <div className="empty">
          <SearchIcon />
          <div className="empty__title">Поиск по SoundCloud, VK, Яндекс Музыке и вашей библиотеке</div>
          <div>Введите название трека, исполнителя или плейлиста</div>
        </div>
      ) : (
        <>
          <CatalogSection
            title="Из SoundCloud"
            ids={scHits.map((t) => `sc:${t.id}`)}
            busy={busy}
            query={query}
          />
          <CatalogSection
            title="Из VK Музыки"
            ids={vkHits.map((t) => `vk:${t.owner_id}_${t.id}`)}
            busy={busy}
            query={query}
          />
          <CatalogSection title="Из Яндекс Музыки" ids={yaHits.map((t) => `ya:${t.id}`)} busy={busy} query={query} />

          {playlistHits.length > 0 && (
            <section className="section">
              <div className="section__head">
                <h2 className="section__title">Плейлисты</h2>
                <span className="section__sub">
                  {playlistHits.length}{" "}
                  {pluralRu(playlistHits.length, "плейлист", "плейлиста", "плейлистов")}
                </span>
              </div>
              <div className="grid">
                {playlistHits.map((pl) => (
                  <MediaCard
                    key={pl.id}
                    title={pl.title}
                    subtitle={pl.subtitle}
                    seed={pl.id}
                    thumb={mediumThumb(pl.thumb)}
                    palette={paletteFor(pl.id)}
                    composition={compositionFor(pl.id)}
                    onOpen={() => go({ name: "playlist", id: pl.id })}
                    onPlay={() => pl.ids.length && playFrom(pl.ids, 0, pl.title)}
                  />
                ))}
              </div>
            </section>
          )}

          {trackHits.length > 0 && (
            <section className="section">
              <div className="section__head">
                <h2 className="section__title">Треки</h2>
                <span className="section__sub">
                  {trackHits.length} {pluralRu(trackHits.length, "трек", "трека", "треков")}
                </span>
              </div>
              <Tracklist ids={trackHits.map((t) => t.id)} contextLabel={`Поиск: ${query}`} />
            </section>
          )}

          {total === 0 && !busy && (
            <div className="empty">
              <SearchIcon />
              <div className="empty__title">Ничего не нашлось</div>
              <div>По запросу «{query}» совпадений нет</div>
            </div>
          )}

          {total === 0 && busy && <div className="hint">Ищем по площадкам…</div>}
        </>
      )}
    </div>
  );
}
