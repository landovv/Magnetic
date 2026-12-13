import { Heart } from "lucide-react";
import { MediaCard } from "../components/MediaCard";
import { Tracklist } from "../components/Tracklist";
import { CoverArt, compositionFor, paletteFor } from "../components/CoverArt";
import { getPlayInfo } from "../data/registry";
import { useLibrary, LIKED_PLAYLIST_ID } from "../store/library";
import { usePlayer } from "../store/player";
import { useNav } from "../store/nav";
import { pluralRu } from "../lib/format";
import { mediumThumb } from "../lib/thumbs";

export function CollectionView() {
  const liked = useLibrary((s) => s.liked);
  const recent = useLibrary((s) => s.recentTracks);
  const userPlaylists = useLibrary((s) => s.userPlaylists);
  const youtubePlaylists = useLibrary((s) => s.youtubePlaylists);
  const vkPlaylists = useLibrary((s) => s.vkPlaylists);
  const yandexPlaylists = useLibrary((s) => s.yandexPlaylists);
  const spotifyPlaylists = useLibrary((s) => s.spotifyPlaylists);
  const soundcloudPlaylists = useLibrary((s) => s.soundcloudPlaylists);
  const imported = useLibrary((s) => s.importedTracks);
  const currentId = usePlayer((s) => s.queue[s.index]);
  const playing = usePlayer((s) => s.playing);
  const playFrom = usePlayer((s) => s.playFrom);
  const go = useNav((s) => s.go);

  const likedIds = liked.filter((id) => getPlayInfo(id));
  const recentIds = recent.filter((id) => getPlayInfo(id)).slice(0, 12);
  const playlistCount =
    userPlaylists.length + youtubePlaylists.length + vkPlaylists.length + yandexPlaylists.length + spotifyPlaylists.length + soundcloudPlaylists.length + (likedIds.length > 0 ? 1 : 0);

  return (
    <div className="view__inner">
      <div className="section">
        <h1 className="section__title">Коллекция</h1>
        <div className="section__sub">
          {playlistCount > 0
            ? `${playlistCount} ${pluralRu(playlistCount, "плейлист", "плейлиста", "плейлистов")}`
            : "Пока нет музыки"}
        </div>
      </div>

      <section className="section">
        <div className="section__head">
          <h2 className="section__title">Любимые треки</h2>
          <span className="section__sub">
            {likedIds.length} {pluralRu(likedIds.length, "трек", "трека", "треков")}
          </span>
        </div>
        {likedIds.length ? (
          <Tracklist ids={likedIds} contextLabel="Любимые треки" />
        ) : (
          <div className="empty">
            <Heart />
            <div className="empty__title">Пока пусто</div>
            <div>Отметьте трек сердцем, и он появится здесь</div>
          </div>
        )}
      </section>

      {(likedIds.length > 0 || userPlaylists.length > 0) && (
        <section className="section">
          <div className="section__head">
            <h2 className="section__title">Плейлисты</h2>
            <span className="section__sub">
              {userPlaylists.length + 1}{" "}
              {pluralRu(userPlaylists.length + 1, "плейлист", "плейлиста", "плейлистов")}
            </span>
          </div>
          <div className="grid">
            <MediaCard
              key={LIKED_PLAYLIST_ID}
              title="Мне нравится"
              subtitle={`${likedIds.length} ${pluralRu(likedIds.length, "трек", "трека", "треков")}`}
              seed={LIKED_PLAYLIST_ID}
              thumb={mediumThumb(getPlayInfo(likedIds[0] ?? "")?.thumb)}
              palette={paletteFor(LIKED_PLAYLIST_ID)}
              composition={compositionFor(LIKED_PLAYLIST_ID)}
              onOpen={() => go({ name: "playlist", id: LIKED_PLAYLIST_ID })}
              onPlay={() => likedIds.length && playFrom(likedIds, 0, "Мне нравится")}
              isPlaying={playing && currentId != null && likedIds.includes(currentId)}
            />
            {userPlaylists.map((p) => (
              <MediaCard
                key={p.id}
                title={p.title}
                subtitle={`${p.trackIds.length} ${pluralRu(p.trackIds.length, "трек", "трека", "треков")}`}
                seed={p.id}
                palette={paletteFor(p.id)}
                composition={compositionFor(p.id)}
                onOpen={() => go({ name: "playlist", id: p.id })}
                onPlay={() => playFrom(p.trackIds, 0, p.title)}
                isPlaying={playing && currentId != null && p.trackIds.includes(currentId)}
              />
            ))}
          </div>
        </section>
      )}

      {youtubePlaylists.length > 0 && (
        <section className="section">
          <div className="section__head">
            <h2 className="section__title">Плейлисты с YouTube</h2>
            <span className="section__sub">
              {youtubePlaylists.length}{" "}
              {pluralRu(youtubePlaylists.length, "плейлист", "плейлиста", "плейлистов")}
            </span>
          </div>
          <div className="grid">
            {youtubePlaylists.map((pl) => (
              <MediaCard
                key={pl.id}
                title={pl.title}
                subtitle={`${pl.uploader} · ${pl.tracks.length} ${pluralRu(pl.tracks.length, "трек", "трека", "треков")}`}
                seed={pl.id}
                thumb={mediumThumb(pl.tracks[0]?.thumb)}
                palette={paletteFor(pl.id)}
                composition={compositionFor(pl.id)}
                onOpen={() => go({ name: "playlist", id: pl.id })}
                onPlay={() => playFrom(pl.tracks.map((t) => `yt:${t.id}`), 0, pl.title)}
              />
            ))}
          </div>
        </section>
      )}

      {vkPlaylists.length > 0 && (
        <section className="section">
          <div className="section__head">
            <h2 className="section__title">Плейлисты из VK</h2>
            <span className="section__sub">
              {vkPlaylists.length}{" "}
              {pluralRu(vkPlaylists.length, "плейлист", "плейлиста", "плейлистов")}
            </span>
          </div>
          <div className="grid">
            {vkPlaylists.map((pl) => (
              <MediaCard
                key={pl.id}
                title={pl.title}
                subtitle={`VK · ${pl.tracks.length} ${pluralRu(pl.tracks.length, "трек", "трека", "треков")}`}
                seed={pl.id}
                thumb={mediumThumb(pl.cover ?? pl.tracks[0]?.thumb)}
                palette={paletteFor(pl.id)}
                composition={compositionFor(pl.id)}
                onOpen={() => go({ name: "playlist", id: pl.id })}
                onPlay={() => playFrom(pl.tracks.map((t) => `vk:${t.owner_id}_${t.id}`), 0, pl.title)}
              />
            ))}
          </div>
        </section>
      )}

      {yandexPlaylists.length > 0 && (
        <section className="section">
          <div className="section__head">
            <h2 className="section__title">Плейлисты с Яндекс Музыки</h2>
            <span className="section__sub">
              {yandexPlaylists.length}{" "}
              {pluralRu(yandexPlaylists.length, "плейлист", "плейлиста", "плейлистов")}
            </span>
          </div>
          <div className="grid">
            {yandexPlaylists.map((pl) => (
              <MediaCard
                key={pl.id}
                title={pl.title}
                subtitle={`${pl.owner} · ${pl.tracks.length} ${pluralRu(pl.tracks.length, "трек", "трека", "треков")}`}
                seed={pl.id}
                thumb={mediumThumb(pl.tracks[0]?.thumb)}
                palette={paletteFor(pl.id)}
                composition={compositionFor(pl.id)}
                onOpen={() => go({ name: "playlist", id: pl.id })}
                onPlay={() => playFrom(pl.tracks.map((t) => `ya:${t.id}`), 0, pl.title)}
              />
            ))}
          </div>
        </section>
      )}

      {spotifyPlaylists.length > 0 && (
        <section className="section">
          <div className="section__head">
            <h2 className="section__title">Плейлисты из Spotify</h2>
            <span className="section__sub">
              {spotifyPlaylists.length}{" "}
              {pluralRu(spotifyPlaylists.length, "плейлист", "плейлиста", "плейлистов")}
            </span>
          </div>
          <div className="grid">
            {spotifyPlaylists.map((pl) => (
              <MediaCard
                key={pl.id}
                title={pl.title}
                subtitle={`${pl.owner} · ${pl.tracks.length} ${pluralRu(pl.tracks.length, "трек", "трека", "треков")}`}
                seed={pl.id}
                thumb={mediumThumb(pl.cover ?? pl.tracks[0]?.thumb)}
                palette={paletteFor(pl.id)}
                composition={compositionFor(pl.id)}
                onOpen={() => go({ name: "playlist", id: pl.id })}
                onPlay={() => playFrom(pl.tracks.map((t) => `sp:${t.id}`), 0, pl.title)}
              />
            ))}
          </div>
        </section>
      )}

      {soundcloudPlaylists.length > 0 && (
        <section className="section">
          <div className="section__head">
            <h2 className="section__title">Плейлисты из SoundCloud</h2>
            <span className="section__sub">
              {soundcloudPlaylists.length}{" "}
              {pluralRu(soundcloudPlaylists.length, "плейлист", "плейлиста", "плейлистов")}
            </span>
          </div>
          <div className="grid">
            {soundcloudPlaylists.map((pl) => (
              <MediaCard
                key={pl.id}
                title={pl.title}
                subtitle={`${pl.owner} · ${pl.tracks.length} ${pluralRu(pl.tracks.length, "трек", "трека", "треков")}`}
                seed={pl.id}
                thumb={mediumThumb(pl.cover ?? pl.tracks[0]?.thumb)}
                palette={paletteFor(pl.id)}
                composition={compositionFor(pl.id)}
                onOpen={() => go({ name: "playlist", id: pl.id })}
                onPlay={() => playFrom(pl.tracks.map((t) => `sc:${t.id}`), 0, pl.title)}
              />
            ))}
          </div>
        </section>
      )}

      {recentIds.length > 0 && (
        <section className="section">
          <div className="section__head">
            <h2 className="section__title">Недавно игравшее</h2>
          </div>
          <Tracklist ids={recentIds} contextLabel="Недавно игравшее" />
        </section>
      )}

      {imported.length > 0 && (
        <section className="section">
          <div className="section__head">
            <h2 className="section__title">Локальные файлы</h2>
            <span className="section__sub">
              {imported.length} {pluralRu(imported.length, "файл", "файла", "файлов")}
            </span>
          </div>
          <div className="rows">
            {imported.map((file, i) => {
              const id = `local:${file.path}`;
              const isCurrent = currentId === id;
              const size = file.size > 1048576 ? `${(file.size / 1048576).toFixed(1)} МБ` : `${Math.round(file.size / 1024)} КБ`;
              return (
                <div key={file.path} className={`row${isCurrent ? " is-current" : ""}`} onDoubleClick={() => playFrom([id], 0, "Локальные файлы")}>
                  <div className="row__lead">{i + 1}</div>
                  <div className="row__main">
                    <div className="row__thumb">
                      <CoverArt seed={id} palette={paletteFor(id)} composition={compositionFor(id)} detail={false} />
                    </div>
                    <div className="row__text">
                      <div className="row__title">{file.title || file.file_name}</div>
                      <div className="row__artist">{file.extension.toUpperCase()}</div>
                    </div>
                  </div>
                  <div className="row__album">{file.file_name}</div>
                  <div className="row__dur mono">{size}</div>
                  <div className="row__actions">
                    <button className="btn" style={{ height: 30, padding: "0 12px" }} onClick={() => playFrom([id], 0, "Локальные файлы")}>
                      Играть
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}