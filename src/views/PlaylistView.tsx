import { Play, Pause, Shuffle, ListMusic, Trash2, Heart, Pencil, Globe, Lock } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Cover } from "../components/Cover";
import { Tracklist } from "../components/Tracklist";
import { mediumThumb } from "../lib/thumbs";
import { getPlayInfo } from "../data/registry";
import { useLibrary, LIKED_PLAYLIST_ID } from "../store/library";
import { useSocial } from "../store/social";
import { syncPublicPlaylists } from "../lib/shared";
import { usePlayer } from "../store/player";
import { useNav } from "../store/nav";
import { useToast } from "../store/toast";
import { shuffleIds } from "../lib/wave";
import { pluralRu } from "../lib/format";

// Длительность анимации расширения рамки поля переименования (мс).
const FRAME_ANIM_MS = 200;

export function PlaylistView({ id }: { id: string }) {
  const userPlaylists = useLibrary((s) => s.userPlaylists);
  const youtube = useLibrary((s) => s.youtubePlaylists.find((p) => p.id === id));
  const vk = useLibrary((s) => s.vkPlaylists.find((p) => p.id === id));
  const yandex = useLibrary((s) => s.yandexPlaylists.find((p) => p.id === id));
  const spotify = useLibrary((s) => s.spotifyPlaylists.find((p) => p.id === id));
  const soundcloud = useLibrary((s) => s.soundcloudPlaylists.find((p) => p.id === id));
  const liked = useLibrary((s) => s.liked);
  const removeYoutubePlaylist = useLibrary((s) => s.removeYoutubePlaylist);
  const removeVkPlaylist = useLibrary((s) => s.removeVkPlaylist);
  const removeYandexPlaylist = useLibrary((s) => s.removeYandexPlaylist);
  const removeSpotifyPlaylist = useLibrary((s) => s.removeSpotifyPlaylist);
  const removeSoundcloudPlaylist = useLibrary((s) => s.removeSoundcloudPlaylist);
  const renamePlaylist = useLibrary((s) => s.renamePlaylist);
  const isPublic = useLibrary((s) => Boolean(s.publicPlaylists[id]));
  const setPlaylistPublic = useLibrary((s) => s.setPlaylistPublic);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [pubBusy, setPubBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const sizerRef = useRef<HTMLSpanElement>(null);
  // Ширину рамки ведём вручную, покадрово (requestAnimationFrame), записывая
  // её прямо в DOM. React-состояние тут не нужно: иначе на каждый символ шёл бы
  // лишний ре-рендер, а ширина обновлялась бы на кадр позже текста.
  const frameRef = useRef<HTMLSpanElement>(null);
  const widthRef = useRef(0); // текущая отрисованная ширина рамки
  const targetRef = useRef(0); // ширина по измерителю (текст + паддинги)
  const fromRef = useRef(0); // ширина, от которой начата текущая анимация
  const startRef = useRef(0); // время старта текущей анимации (performance.now)
  const rafRef = useRef<number | null>(null);
  // Режим переименования храним и в ref: обработчик blur срабатывает
  // вне цикла React и по нему нельзя надёжно определить текущее состояние.
  const editingRef = useRef(false);
  const playing = usePlayer((s) => s.playing);
  const currentId = usePlayer((s) => s.queue[s.index]);
  const playFrom = usePlayer((s) => s.playFrom);
  const toggle = usePlayer((s) => s.toggle);
  const go = useNav((s) => s.go);
  const showToast = useToast((s) => s.show);

  const isLiked = id === LIKED_PLAYLIST_ID;
  const likedIds = useMemo(() => liked.filter((x) => getPlayInfo(x)), [liked]);
  const user = userPlaylists.find((p) => p.id === id);
  // Плейлист, открытый другим пользователем: он приходит не из библиотеки, а из
  // соцстора (по id строки `shares`), поэтому его треки и заголовок берём оттуда.
  const shared = useSocial((s) => s.shared[id]);
  const owned = Boolean(user || youtube || vk || yandex || spotify || soundcloud);
  // Делиться можно своими плейлистами (включая «Мне нравится»).
  const canShare = isLiked || owned;
  const title = isLiked
    ? "Мне нравится"
    : shared?.title ?? user?.title ?? youtube?.title ?? vk?.title ?? yandex?.title ?? spotify?.title ?? soundcloud?.title ?? "Плейлист";
  const subtitle = isLiked
    ? "Ваш плейлист"
    : shared
      ? `@${shared.owner} · открытый плейлист`
      : youtube
        ? `${youtube.uploader} · с YouTube`
        : vk
          ? "VK"
          : yandex
            ? `${yandex.owner} · Яндекс Музыка`
            : spotify
              ? `${spotify.owner} · Spotify`
              : soundcloud
                ? `${soundcloud.owner} · SoundCloud`
                : "Ваш плейлист";
  const canRename = !isLiked && owned;

  // Текст (input) растёт мгновенно по невидимому дубликату и никогда не
  // прокручивается. Визуальная рамка — отдельный слой, её ширину анимируем сами
  // через requestAnimationFrame во ВРЕМЕНИ (фиксированная длительность), а не
  // «на глазок» по кадрам: поэтому анимация одинакова на 60/120/144 Гц и её
  // невозможно случайно потерять. Пишем ширину прямо в DOM, без React-состояния,
  // поэтому нет задержки на лишний рендер.
  //
  // Чтобы отставание рамки не читалось как «текст убежал вперёд», сам текст мы
  // подрезаем по ведущему (правому) краю рамки через clip-path: буквы видны
  // только левее её края и «проявляются» ровно тогда, когда рамка до них доедет.
  useLayoutEffect(() => {
    const sizer = sizerRef.current;
    const frame = frameRef.current;
    if (!sizer || !frame) return;
    const next = sizer.offsetWidth;

    // Применяем текущую ширину к рамке и синхронно подрезаем текст, чтобы он не
    // показывался правее её ведущего края. Пишем прямо в DOM, без ре-рендера.
    const apply = (w: number) => {
      frame.style.width = `${w}px`;
      const input = inputRef.current;
      if (!input) return;
      // Смещаем правую границу клипа на «отставание» рамки от полной ширины
      // текста: то, что ещё не «доехало», скрыто.
      const cut = Math.max(0, targetRef.current - w);
      input.style.clipPath = cut > 0.5 ? `inset(0 ${cut}px 0 0)` : "";
    };

    // Первое измерение — ставим ширину мгновенно, без анимации «из нуля».
    if (widthRef.current === 0) {
      widthRef.current = next;
      targetRef.current = next;
      apply(next);
      return;
    }

    targetRef.current = next;

    if (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
    ) {
      widthRef.current = next;
      apply(next);
      return;
    }

    // Любое изменение текста стартует новую анимацию от ТЕКУЩЕЙ отрисованной
    // ширины — при быстром вводе движение остаётся непрерывным и плавным.
    fromRef.current = widthRef.current;
    startRef.current = performance.now();
    // Обновляем клип под новый target сразу, не дожидаясь кадра.
    apply(widthRef.current);

    const step = (now: number) => {
      const node = frameRef.current;
      if (!node) {
        rafRef.current = null;
        return;
      }
      const t = Math.min(1, (now - startRef.current) / FRAME_ANIM_MS);
      const eased = 1 - Math.pow(1 - t, 3); // ease-out cubic
      const w = fromRef.current + (targetRef.current - fromRef.current) * eased;
      widthRef.current = w;
      apply(w);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        widthRef.current = targetRef.current;
        apply(widthRef.current);
        rafRef.current = null;
      }
    };

    // Если анимация ещё идёт — она сама подхватит обновлённый target и старт,
    // поэтому новый цикл не запускаем (иначе было бы несколько циклов сразу).
    if (rafRef.current == null) rafRef.current = requestAnimationFrame(step);
  }, [draft, title, editing]);

  // Отменяем незавершённый кадр при размонтировании.
  useEffect(() => () => {
    if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
  }, []);

  const beginRename = () => {
    setDraft(title);
    editingRef.current = true;
    setEditing(true);
    inputRef.current?.focus();
    inputRef.current?.select();
  };

  const commitRename = () => {
    if (!editingRef.current) return;
    editingRef.current = false;
    setEditing(false);
    const next = draft.trim();
    if (next && next !== title) renamePlaylist(id, next);
    inputRef.current?.blur();
  };

  const cancelRename = () => {
    editingRef.current = false;
    setEditing(false);
    setDraft(title);
    inputRef.current?.blur();
  };
  // Keep the id list referentially stable: a new array on every player tick would
  // re-render every row of the playlist (a ~250 ms hiccup that hides animations).
  const ids = useMemo(() => {
    if (isLiked) return likedIds;
    if (shared) return shared.trackIds;
    if (user) return user.trackIds;
    if (youtube) return youtube.tracks.map((t) => `yt:${t.id}`);
    if (vk) return vk.tracks.map((t) => `vk:${t.owner_id}_${t.id}`);
    if (yandex) return yandex.tracks.map((t) => `ya:${t.id}`);
    if (spotify) return spotify.tracks.map((t) => `sp:${t.id}`);
    if (soundcloud) return soundcloud.tracks.map((t) => `sc:${t.id}`);
    return [];
  }, [isLiked, likedIds, shared, user, youtube, vk, yandex, spotify, soundcloud]);

  const isThis = currentId != null && ids.includes(currentId);
  const coverThumb = isLiked
    ? getPlayInfo(likedIds[0] ?? "")?.thumb
    : shared
      ? getPlayInfo(shared.trackIds[0] ?? "")?.thumb
      : youtube?.tracks[0]?.thumb ?? vk?.cover ?? vk?.tracks[0]?.thumb ?? yandex?.tracks[0]?.thumb ?? spotify?.cover ?? spotify?.tracks[0]?.thumb ?? soundcloud?.cover ?? soundcloud?.tracks[0]?.thumb;
  const play = () => {
    if (!ids.length) return;
    if (isThis && playing) {
      toggle();
      return;
    }
    playFrom(ids, 0, title);
  };

  const removePlaylist = () => {
    if (youtube) removeYoutubePlaylist(youtube.id);
    else if (vk) removeVkPlaylist(vk.id);
    else if (yandex) removeYandexPlaylist(yandex.id);
    else if (spotify) removeSpotifyPlaylist(spotify.id);
    else if (soundcloud) removeSoundcloudPlaylist(soundcloud.id);
    else return;
    showToast("Плейлист удалён");
    go({ name: "collection" });
  };

  // Открывает плейлист для других или снова прячет его. Сначала меняем флаг
  // оптимистично, затем перепубликовываем полный набор открытых плейлистов.
  const togglePublic = async () => {
    if (pubBusy) return;
    const next = !isPublic;
    setPlaylistPublic(id, next);
    setPubBusy(true);
    try {
      await syncPublicPlaylists();
      showToast(next ? "Плейлист открыт для других" : "Плейлист скрыт");
    } catch (error) {
      setPlaylistPublic(id, !next);
      showToast(error instanceof Error ? error.message : "Не удалось изменить доступ");
    } finally {
      setPubBusy(false);
    }
  };

  return (
    <div className="view__inner">
      <div className="pagehead">
        <div className="pagehead__cover">
          <Cover
            seed={`pl-${id}`}
            thumb={mediumThumb(coverThumb)}
            palette="ember"
            composition="field"
          />
        </div>
        <div className="pagehead__body">
          <div className="pagehead__eyebrow">
            {shared
              ? `Плейлист @${shared.owner}`
              : youtube
                ? "Плейлист с YouTube"
                : vk
                  ? "Плейлист из VK"
                  : yandex
                    ? "Плейлист с Яндекс Музыки"
                    : spotify
                      ? "Плейлист из Spotify"
                      : soundcloud
                        ? "Плейлист из SoundCloud"
                        : "Плейлист"}
          </div>
          <h1 className="pagehead__title">
            <span className={`pagehead__swap${editing ? " is-editing" : ""}`}>
              <span className="pagehead__swap-item pagehead__swap-view">
                <span className="pagehead__swap-text">{title}</span>
                {canRename && (
                  <button
                    type="button"
                    className="pagehead__rename"
                    aria-label="Переименовать плейлист"
                    title="Переименовать"
                    onClick={beginRename}
                  >
                    <Pencil size={18} />
                  </button>
                )}
              </span>
              <span className="pagehead__swap-item pagehead__input-wrap">
                <span ref={sizerRef} className="pagehead__title-sizer" aria-hidden="true">
                  {editing ? draft : title}
                </span>
                <span ref={frameRef} className="pagehead__frame" aria-hidden="true" />
                <input
                  ref={inputRef}
                  className="pagehead__title-input"
                  value={draft}
                  size={1}
                  maxLength={120}
                  tabIndex={editing ? 0 : -1}
                  onChange={(event) => setDraft(event.target.value)}
                  onBlur={commitRename}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") commitRename();
                    else if (event.key === "Escape") cancelRename();
                  }}
                />
              </span>
            </span>
          </h1>
          <div className="pagehead__meta">
            <span>
              {subtitle} · {ids.length} {pluralRu(ids.length, "трек", "трека", "треков")}
            </span>
            {canShare && (
              <button
                type="button"
                className="pagehead__visibility"
                onClick={() => void togglePublic()}
                disabled={pubBusy}
                aria-pressed={isPublic}
                title={
                  isPublic
                    ? "Плейлист видят другие — нажмите, чтобы скрыть"
                    : "Плейлист виден только вам — нажмите, чтобы открыть"
                }
              >
                {isPublic ? <Globe size={16} /> : <Lock size={16} />}
              </button>
            )}
          </div>
          <div className="pagehead__actions">
            <button className="btn btn--primary btn--hero" onClick={play} disabled={!ids.length}>
              {isThis && playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
              {isThis && playing ? "Пауза" : "Слушать"}
            </button>
            <button className="btn btn--hero" onClick={() => ids.length && playFrom(shuffleIds(ids), 0, title)} disabled={!ids.length}>
              <Shuffle size={18} />
              Перемешать
            </button>
            {(youtube || vk || yandex || spotify || soundcloud) && (
              <button className="btn btn--hero" onClick={removePlaylist}>
                <Trash2 size={18} />
                Удалить
              </button>
            )}
          </div>
        </div>
      </div>

      {ids.length ? (
        <Tracklist ids={ids} contextLabel={title} />
      ) : isLiked ? (
        <div className="empty">
          <Heart />
          <div className="empty__title">Пока нет любимых треков</div>
          <div>Отмечайте треки сердцем — они появятся здесь</div>
        </div>
      ) : (
        <div className="empty">
          <ListMusic />
          <div className="empty__title">Плейлист пуст</div>
          <div>Добавляйте треки из меню «Ещё» на любой строке</div>
        </div>
      )}
    </div>
  );
}
