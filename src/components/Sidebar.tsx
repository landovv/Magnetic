import { useLayoutEffect, useRef } from "react";
import { Home, Search, Waves, Library, Users, Plus, Settings, UserCircle2, Heart } from "lucide-react";
import { YoutubeIcon, VkIcon, YandexIcon, SpotifyIcon, SoundCloudIcon } from "./icons";
import { useNav, type View } from "../store/nav";
import { useLibrary, LIKED_PLAYLIST_ID } from "../store/library";
import { getPlayInfo } from "../data/registry";
import { useProfile } from "../store/profile";
import { useSettings } from "../store/settings";
import { pluralRu } from "../lib/format";
import { springStep, springSettled } from "../lib/spring";

const primary: { to: View; icon: typeof Home; label: string }[] = [
  { to: { name: "home" }, icon: Home, label: "Главная" },
  { to: { name: "search" }, icon: Search, label: "Поиск" },
  { to: { name: "wave" }, icon: Waves, label: "Моя волна" },
  { to: { name: "collection" }, icon: Library, label: "Коллекция" },
  { to: { name: "people" }, icon: Users, label: "Люди" },
  { to: { name: "settings" }, icon: Settings, label: "Настройки" },
];

/** One pill marks the current item inside a list. It is positioned by hand so it
 *  can spring between items instead of blinking on and off. The spring state
 *  lives outside the effect, so retargeting mid-flight keeps both position and
 *  momentum. */
function usePill(
  containerRef: { current: HTMLElement | null },
  pillRef: { current: HTMLSpanElement | null },
  activeIndex: number,
  selector: string,
) {
  const reduceMotion = useSettings((s) => s.reduceMotion);
  const motion = useRef({ y: 0, v: 0, target: 0, frame: 0, visible: false });

  useLayoutEffect(() => {
    const container = containerRef.current;
    const pill = pillRef.current;
    if (!container || !pill) return;

    const m = motion.current;
    const items = container.querySelectorAll<HTMLElement>(selector);
    const active = activeIndex >= 0 ? items[activeIndex] : null;
    const prefersStill = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
    const still = reduceMotion || prefersStill;

    const stop = () => {
      if (m.frame) cancelAnimationFrame(m.frame);
      m.frame = 0;
    };

    const draw = () => {
      pill.style.transform = `translateY(${m.y}px)`;
    };

    const start = () => {
      if (m.frame) return;
      let last = performance.now();
      const tick = (now: number) => {
        // Fixed substeps keep the spring stable whatever the frame rate does.
        const dt = Math.max(0, Math.min((now - last) / 1000, 1 / 30));
        last = now;
        springStep(m, dt);
        draw();
        if (springSettled(m)) {
          m.y = m.target;
          m.v = 0;
          draw();
          m.frame = 0;
          return;
        }
        m.frame = requestAnimationFrame(tick);
      };
      m.frame = requestAnimationFrame(tick);
    };

    const place = () => {
      if (!active) {
        // Nothing in this list is current: let the pill fade out.
        stop();
        m.visible = false;
        m.v = 0;
        pill.style.opacity = "0";
        return;
      }

      pill.style.height = `${active.offsetHeight}px`;
      m.target = active.offsetTop;

      if (!m.visible || still) {
        // Appear where the item belongs instead of sliding in from the last one.
        stop();
        m.y = m.target;
        m.v = 0;
        m.visible = true;
        draw();
      } else {
        start();
      }
      pill.style.opacity = "1";
    };

    place();
    const observer = new ResizeObserver(place);
    observer.observe(container);
    return () => {
      observer.disconnect();
      stop();
    };
  }, [activeIndex, reduceMotion, selector]);
}

export function Sidebar() {
  const view = useNav((s) => s.view);
  const go = useNav((s) => s.go);
  const userPlaylists = useLibrary((s) => s.userPlaylists);
  const youtubePlaylists = useLibrary((s) => s.youtubePlaylists);
  const vkPlaylists = useLibrary((s) => s.vkPlaylists);
  const yandexPlaylists = useLibrary((s) => s.yandexPlaylists);
  const spotifyPlaylists = useLibrary((s) => s.spotifyPlaylists);
  const soundcloudPlaylists = useLibrary((s) => s.soundcloudPlaylists);
  const liked = useLibrary((s) => s.liked);
  const createPlaylist = useLibrary((s) => s.createPlaylist);
  const profile = useProfile();

  const isActive = (to: View) => to.name === view.name && (to.id ?? "") === (view.id ?? "");

  const railRef = useRef<HTMLElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listPillRef = useRef<HTMLSpanElement>(null);

  const railIndex = primary.findIndex((item) => isActive(item.to));
  const playlists = [
    { id: LIKED_PLAYLIST_ID },
    ...userPlaylists,
    ...youtubePlaylists,
    ...vkPlaylists,
    ...yandexPlaylists,
    ...spotifyPlaylists,
    ...soundcloudPlaylists,
  ];
  const playlistIndex = playlists.findIndex((pl) => isActive({ name: "playlist", id: pl.id }));

  usePill(railRef, pillRef, railIndex, ".nav__item");
  usePill(listRef, listPillRef, playlistIndex, ".pl-item");

  const addPlaylist = () => {
    const id = createPlaylist(`Плейлист ${userPlaylists.length + 1}`);
    go({ name: "playlist", id });
  };

  const likedCount = liked.filter((entry) => getPlayInfo(entry)).length;

  return (
    <aside className="sidebar">
      <nav className="nav nav--rail" ref={railRef} aria-label="Разделы">
        <span className="nav__pill" ref={pillRef} aria-hidden />
        {primary.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.label}
              className="nav__item"
              aria-current={isActive(item.to) ? "page" : undefined}
              onClick={() => go(item.to)}
            >
              <Icon />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="side__group">
        <div className="side__head">
          <span className="side__title">Плейлисты</span>
          <button className="iconbtn" style={{ width: 26, height: 26 }} aria-label="Новый плейлист" onClick={addPlaylist}>
            <Plus size={16} />
          </button>
        </div>
        <div className="nav side__list" ref={listRef}>
          <span className="nav__pill" ref={listPillRef} aria-hidden />
          <button
            className="pl-item pl-item--liked"
            aria-current={isActive({ name: "playlist", id: LIKED_PLAYLIST_ID }) ? "page" : undefined}
            onClick={() => go({ name: "playlist", id: LIKED_PLAYLIST_ID })}
          >
            <div className="pl-item__title">
              <Heart size={15} fill="currentColor" />
              Мне нравится
            </div>
            <div className="pl-item__sub">
              {likedCount} {pluralRu(likedCount, "трек", "трека", "треков")}
            </div>
          </button>
          {userPlaylists.map((pl) => (
            <button
              key={pl.id}
              className="pl-item"
              aria-current={isActive({ name: "playlist", id: pl.id }) ? "page" : undefined}
              onClick={() => go({ name: "playlist", id: pl.id })}
            >
              <div className="pl-item__title">{pl.title}</div>
              <div className="pl-item__sub">
                {pl.trackIds.length} {pluralRu(pl.trackIds.length, "трек", "трека", "треков")}
              </div>
            </button>
          ))}
          {youtubePlaylists.map((pl) => (
            <button
              key={pl.id}
              className="pl-item pl-item--yt"
              aria-current={isActive({ name: "playlist", id: pl.id }) ? "page" : undefined}
              onClick={() => go({ name: "playlist", id: pl.id })}
            >
              <div className="pl-item__title">
                <YoutubeIcon size={15} />
                {pl.title}
              </div>
              <div className="pl-item__sub">
                {pl.uploader} · {pl.tracks.length} {pluralRu(pl.tracks.length, "трек", "трека", "треков")}
              </div>
            </button>
          ))}
          {vkPlaylists.map((pl) => (
            <button
              key={pl.id}
              className="pl-item pl-item--vk"
              aria-current={isActive({ name: "playlist", id: pl.id }) ? "page" : undefined}
              onClick={() => go({ name: "playlist", id: pl.id })}
            >
              <div className="pl-item__title">
                <VkIcon size={15} />
                {pl.title}
              </div>
              <div className="pl-item__sub">
                VK · {pl.tracks.length} {pluralRu(pl.tracks.length, "трек", "трека", "треков")}
              </div>
            </button>
          ))}
          {yandexPlaylists.map((pl) => (
            <button
              key={pl.id}
              className="pl-item pl-item--ya"
              aria-current={isActive({ name: "playlist", id: pl.id }) ? "page" : undefined}
              onClick={() => go({ name: "playlist", id: pl.id })}
            >
              <div className="pl-item__title">
                <YandexIcon size={15} />
                {pl.title}
              </div>
              <div className="pl-item__sub">
                Яндекс Музыка · {pl.tracks.length} {pluralRu(pl.tracks.length, "трек", "трека", "треков")}
              </div>
            </button>
          ))}
          {spotifyPlaylists.map((pl) => (
            <button
              key={pl.id}
              className="pl-item pl-item--sp"
              aria-current={isActive({ name: "playlist", id: pl.id }) ? "page" : undefined}
              onClick={() => go({ name: "playlist", id: pl.id })}
            >
              <div className="pl-item__title">
                <SpotifyIcon size={15} />
                {pl.title}
              </div>
              <div className="pl-item__sub">
                Spotify · {pl.tracks.length} {pluralRu(pl.tracks.length, "трек", "трека", "треков")}
              </div>
            </button>
          ))}
          {soundcloudPlaylists.map((pl) => (
            <button
              key={pl.id}
              className="pl-item pl-item--sc"
              aria-current={isActive({ name: "playlist", id: pl.id }) ? "page" : undefined}
              onClick={() => go({ name: "playlist", id: pl.id })}
            >
              <div className="pl-item__title">
                <SoundCloudIcon size={15} />
                {pl.title}
              </div>
              <div className="pl-item__sub">
                SoundCloud · {pl.tracks.length} {pluralRu(pl.tracks.length, "трек", "трека", "треков")}
              </div>
            </button>
          ))}
        </div>
      </div>

      <div className="side__foot">
        <button
          className="cabinet-chip"
          aria-current={isActive({ name: "cabinet" }) ? "page" : undefined}
          onClick={() => go({ name: "cabinet" })}
        >
          <span
            className={`cabinet-chip__avatar${profile.avatar ? " has-photo" : ""}`}
            style={profile.avatar ? undefined : { background: `hsl(${profile.hue} 42% 42%)` }}
            aria-hidden
          >
            {profile.avatar ? (
              <img src={profile.avatar} alt="" />
            ) : profile.name.trim() ? (
              profile.name.trim().charAt(0).toUpperCase()
            ) : (
              <UserCircle2 size={18} />
            )}
          </span>
          <span className="cabinet-chip__text">
            <span className="cabinet-chip__name">{profile.name || "Гость"}</span>
            <span className="cabinet-chip__sub">{profile.username ? `@${profile.username}` : "Личный кабинет"}</span>
          </span>
        </button>
      </div>
    </aside>
  );
}