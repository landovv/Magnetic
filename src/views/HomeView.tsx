import { useEffect, useRef, useState } from "react";
import { Play, SlidersHorizontal, Waves } from "lucide-react";
import { MediaCard } from "../components/MediaCard";
import { Tracklist } from "../components/Tracklist";
import { Wave, Spectrum } from "../components/viz";
import { compositionFor, paletteFor } from "../components/CoverArt";
import { getPlayInfo } from "../data/registry";
import { usePlayer } from "../store/player";
import { useLibrary, LIKED_PLAYLIST_ID } from "../store/library";
import { useNav } from "../store/nav";
import { useProfile } from "../store/profile";
import { useSettings } from "../store/settings";
import { useToast } from "../store/toast";
import { VibeFan } from "../components/VibeFan";
import { pluralRu } from "../lib/format";
import { mediumThumb, largeThumb } from "../lib/thumbs";
import { VIBES, buildVibeQueue, primeVibeAudio, vibeOfHour, type Vibe } from "../lib/vibe";

/** Picks a fresh set of hero covers once per launch, and keeps them for the
 *  whole session so navigating away and back does not lose them. */
let coversCache: { id: string; thumb: string }[] | null = null;

function shuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const GREETINGS: Record<Vibe, string> = {
  morning: "Доброе утро",
  day: "Добрый день",
  evening: "Добрый вечер",
  night: "Доброй ночи",
};

/** A line for the hero, grouped by the time of day. Chosen once per launch so
 *  it stays put while you browse. */
const QUOTES: Record<Vibe, string[]> = {
  morning: [
    "Солнце уже встало, а твой главный трек дня еще не прозвучал.",
    "Никакой спешки. Сделай глоток кофе и выбери музыку для старта.",
    "Лучший будильник — это песня, которую хочется подпевать с первой секунды.",
    "Утренний воздух и любимый бит в ушах. Идеальное комбо?",
    "Настраиваемся на хороший день. Какой жанр сегодня за главного?",
    "Пока город только просыпается, у тебя уже есть свой саундтрек.",
    "Свежее утро требует свежего звучания. Поищем новинки?",
    "Даже самый пасмурный рассвет исправит пара правильных аккордов.",
    "Время потянуться, улыбнуться и нажать на Play.",
    "С чего начнем: с чего-то знакомого до мурашек или откроем новое?",
    "Пусть это утро звучит именно так, как хочется тебе.",
    "Планы на день подождут пару минут. Сначала — музыка.",
    "Заряд бодрости уже загружен. Осталось только надеть наушники.",
    "Новый день — чистый лист. Напишем для него крутой плейлист?",
    "Доброе утро! Твоя медиатека уже скучала.",
  ],
  day: [
    "Середина дня — отличный повод освежить голову любимым альбомом.",
    "Если задачи навалились, просто включи фоновый бит и выдохни.",
    "Музыка помогает держать темп, когда вокруг слишком много суеты.",
    "Обеденный перерыв вкуснее с хорошим треком на фоне.",
    "Поймай свою волну посреди рабочего дня.",
    "Иногда один удачный трек способен перезагрузить весь день.",
    "Куда бы ты ни шел сейчас, хорошая музыка сделает дорогу приятнее.",
    "Не забывай делать маленькие музыкальные паузы.",
    "Время добавить немного драйва в этот день. Что включим?",
    "Пусть дедлайны подождут, пока играет припев.",
    "Дневной свет и любимые ритмы — всё, что нужно прямо сейчас.",
    "Хочется чего-то энергичного или спокойного для концентрации?",
    "Твой личный островок тишины и любимой музыки посреди шумного дня.",
    "Сделай погромче, если этот день требует больше энергии.",
    "Пара треков для вдохновения — и можно двигаться дальше.",
  ],
  evening: [
    "Время снять наушники с режима «работа» и переключить на «отдых».",
    "Вечерний свет, плед и альбом, который давно хотелось переслушать.",
    "Закат — лучшее время для красивых мелодий и глубоких текстов.",
    "Выдыхай. Всё самое сложное за сегодня уже позади.",
    "Включаем режим беззаботности. Какая песня откроет этот вечер?",
    "Вечер создан для того, чтобы никуда не торопиться и просто слушать.",
    "Смени шум улицы на любимое звучание.",
    "Самое время устроить маленький домашний концерт только для себя.",
    "Пусть этот вечер пройдет под аккомпанемент твоих любимых исполнителей.",
    "Наливай чай и выбирай саундтрек для уютного завершения дня.",
    "Когда темнеет за окном, музыка начинает звучать глубже.",
    "Отличный вечер, чтобы заново влюбиться в старый плейлист.",
    "Пора отпустить суету. Что поставим на репит?",
    "Вечерние часы пролетают незаметно, когда в ушах играет то самое.",
    "Время для себя и для музыки, которая тебя понимает.",
  ],
  night: [
    "Все уже видят сны, а у нас тут своя ночная дискотека в наушниках.",
    "Ночь — время для самой искренней и атмосферной музыки.",
    "Послушаем еще пару спокойных мелодий, чтобы легче уснуть?",
    "Когда за окном темно, каждый звук чувствуется в два раза сильнее.",
    "Полуночный клуб любителей хорошей музыки открыт.",
    "Если мысли не дают уснуть, просто доверься любимому плейлисту.",
    "Тихий ночной вайб: минимум слов, максимум атмосферы.",
    "Часы показывают ночь, но для любимого трека всегда подходящее время.",
    "Давай включим что-то мягкое и убаюкивающее?",
    "Самые лучшие музыкальные открытия случаются после полуночи.",
    "Ночной город и правильный бит в ушах — особая магия.",
    "Не торопись выключать. Дослушаем этот трек до конца?",
    "Время замедлилось. Идеальный момент для эмбиента или любимого лоу-фая.",
    "Твоя личная ночная радиостанция уже в эфире.",
    "Пусть эти треки станут твоей колыбельной на сегодня.",
  ],
};

let quoteCache: { part: Vibe; text: string } | null = null;

function pickQuote(part: Vibe): string {
  if (!quoteCache || quoteCache.part !== part) {
    const list = QUOTES[part];
    quoteCache = { part, text: list[Math.floor(Math.random() * list.length)] };
  }
  return quoteCache.text;
}

type HeroLine = { part: Vibe; greeting: string; quote: string };

function heroLine(part: Vibe): HeroLine {
  return { part, greeting: GREETINGS[part], quote: pickQuote(part) };
}

/** The greeting currently on screen. Lives outside the component so coming back
 *  to Home does not replay the swap animation for a line that never changed. */
let lastHeroPart: Vibe | null = null;

type HomePlaylist = {
  id: string;
  title: string;
  subtitle: string;
  thumb?: string;
  ids: string[];
};

export function HomeView() {
  const playing = usePlayer((s) => s.playing);
  const playFrom = usePlayer((s) => s.playFrom);
  const go = useNav((s) => s.go);
  const userPlaylists = useLibrary((s) => s.userPlaylists);
  const youtubePlaylists = useLibrary((s) => s.youtubePlaylists);
  const vkPlaylists = useLibrary((s) => s.vkPlaylists);
  const yandexPlaylists = useLibrary((s) => s.yandexPlaylists);
  const imported = useLibrary((s) => s.importedTracks);
  const recent = useLibrary((s) => s.recentTracks);
  const liked = useLibrary((s) => s.liked);
  const visualizer = useSettings((st) => st.visualizer);
  const showToast = useToast((s) => s.show);
  const username = useProfile((s) => s.username);
  const displayName = useProfile((s) => s.name);
  const [covers, setCovers] = useState<{ id: string; thumb: string }[]>(() => coversCache ?? []);
  const [hero, setHero] = useState<HeroLine>(() => heroLine(vibeOfHour(new Date().getHours())));
  // Animate the greeting only when it really changes (time-of-day boundary),
  // not when the view is simply remounted after navigating away and back.
  const [heroSwap, setHeroSwap] = useState(() => hero.part !== lastHeroPart);
  const [fanOpen, setFanOpen] = useState(false);
  const vibeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    lastHeroPart = hero.part;
  }, [hero.part]);

  // If the player stays open across a boundary (leaving it running overnight),
  // refresh the greeting, the quote and the vibe for the new part of the day.
  useEffect(() => {
    const tick = () => {
      const part = vibeOfHour(new Date().getHours());
      if (part === lastHeroPart) return;
      setHeroSwap(true);
      setHero(heroLine(part));
    };
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, []);

  // Close the vibe fan on an outside click or Escape.
  useEffect(() => {
    if (!fanOpen) return;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target?.closest(".vfan")) return;
      if (vibeBtnRef.current?.contains(target)) return;
      setFanOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFanOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [fanOpen]);

  const likedIds = liked.filter((id) => getPlayInfo(id));
  const playlists: HomePlaylist[] = [
    ...(likedIds.length
      ? [
          {
            id: LIKED_PLAYLIST_ID,
            title: "Мне нравится",
            subtitle: `Ваш плейлист · ${likedIds.length} ${pluralRu(likedIds.length, "трек", "трека", "треков")}`,
            thumb: getPlayInfo(likedIds[0])?.thumb,
            ids: likedIds,
          },
        ]
      : []),
    ...userPlaylists.map((p) => ({
      id: p.id,
      title: p.title,
      subtitle: `${p.trackIds.length} ${pluralRu(p.trackIds.length, "трек", "трека", "треков")}`,
      ids: p.trackIds,
    })),
    ...youtubePlaylists.map((p) => ({
      id: p.id,
      title: p.title,
      subtitle: `YouTube · ${p.tracks.length} ${pluralRu(p.tracks.length, "трек", "трека", "треков")}`,
      thumb: p.tracks[0]?.thumb,
      ids: p.tracks.map((t) => `yt:${t.id}`),
    })),
    ...vkPlaylists.map((p) => ({
      id: p.id,
      title: p.title,
      subtitle: `VK · ${p.tracks.length} ${pluralRu(p.tracks.length, "трек", "трека", "треков")}`,
      thumb: p.cover ?? p.tracks[0]?.thumb,
      ids: p.tracks.map((t) => `vk:${t.owner_id}_${t.id}`),
    })),
    ...yandexPlaylists.map((p) => ({
      id: p.id,
      title: p.title,
      subtitle: `Яндекс Музыка · ${p.tracks.length} ${pluralRu(p.tracks.length, "трек", "трека", "треков")}`,
      thumb: p.tracks[0]?.thumb,
      ids: p.tracks.map((t) => `ya:${t.id}`),
    })),
  ];
  const playable =
    imported.length +
    userPlaylists.reduce((n, p) => n + p.trackIds.length, 0) +
    youtubePlaylists.reduce((n, p) => n + p.tracks.length, 0) +
    vkPlaylists.reduce((n, p) => n + p.tracks.length, 0) +
    yandexPlaylists.reduce((n, p) => n + p.tracks.length, 0);
  const recentIds = recent.filter((id) => getPlayInfo(id)).slice(0, 8);

  // Three covers from the listener's own playlists, chosen once per launch.
  useEffect(() => {
    if (coversCache) return;
    const seen = new Set<string>();
    const pool: { id: string; thumb: string }[] = [];
    for (const playlist of playlists) {
      for (const id of playlist.ids) {
        if (seen.has(id)) continue;
        seen.add(id);
        const thumb = getPlayInfo(id)?.thumb;
        if (thumb) pool.push({ id, thumb: largeThumb(thumb) ?? thumb });
      }
    }
    if (!pool.length) return;
    coversCache = shuffle(pool).slice(0, 4);
    setCovers(coversCache);
  }, [playlists]);

  /** Plays a time-of-day vibe built entirely from the listener's own library. */
  const startVibe = (vibe: Vibe) => {
    const ids = buildVibeQueue(vibe);
    if (!ids.length) {
      showToast("Вайб собирается из вашей музыки — сначала добавьте треки");
      return;
    }
    playFrom(ids, 0, VIBES[vibe].title);
    primeVibeAudio(ids);
  };

  /** Choosing a vibe updates the whole hero (greeting, quote, badge) and starts
   *  a matching run of the listener's own music. */
  const pickVibe = (vibe: Vibe) => {
    setHeroSwap(true);
    setHero(heroLine(vibe));
    startVibe(vibe);
  };

  const who = displayName || username || "друг";

  return (
    <div className="view__inner">
      <section className="hero">
        <div className="hero__lead">
          <div className="hero__eyebrow">{VIBES[hero.part].eyebrow}</div>
          <div
            key={hero.part}
            className={"hero__hello" + (heroSwap ? " hero__hello--swap" : "")}
          >
            <h1 className="hero__title">
              {hero.greeting}, {who}
            </h1>
            <p className="hero__quote">«{hero.quote}»</p>
          </div>
          <div className="hero__actions">
            <button className="btn btn--primary btn--hero" onClick={() => startVibe(hero.part)}>
              <Play size={18} fill="currentColor" />
              Включить
            </button>
            <button
              className={`btn btn--hero${fanOpen ? " is-open" : ""}`}
              ref={vibeBtnRef}
              aria-haspopup="true"
              aria-expanded={fanOpen}
              onClick={() => setFanOpen((open) => !open)}
            >
              <SlidersHorizontal size={18} />
              Настроить
            </button>
          </div>
          <div className="hero__eyebrow" style={{ marginTop: 18 }}>
            {playable
              ? `${playable} ${pluralRu(playable, "трек", "трека", "треков")} в вашей музыке`
              : "Пока нет музыки для вайба"}
          </div>
        </div>
        <div className="hero__art">
          {covers.length > 0 && (
            <div className="hero__covers" aria-hidden>
              {covers.map((cover) => (
                <div className="hero__cover" key={cover.id}>
                  <span
                    className="hero__cover-art"
                    style={{ backgroundImage: `url("${cover.thumb}")` }}
                  />
                </div>
              ))}
            </div>
          )}
          {visualizer !== "off" && covers.length === 0 && (
            <div className="hero__wave" aria-hidden>
              {visualizer === "bars" ? <Spectrum active={playing} /> : <Wave active={playing} />}
            </div>
          )}
        </div>
      </section>

      <VibeFan
        open={fanOpen}
        active={hero.part}
        anchor={vibeBtnRef.current}
        onPick={pickVibe}
      />

      {playlists.length > 0 ? (
        <section className="section">
          <div className="section__head">
            <h2 className="section__title">Ваши плейлисты</h2>
            <span className="section__sub">
              {playlists.length} {pluralRu(playlists.length, "плейлист", "плейлиста", "плейлистов")}
            </span>
          </div>
          <div className="grid">
            {playlists.map((pl) => (
              <MediaCard
                key={pl.id}
                title={pl.title}
                subtitle={pl.subtitle}
                seed={pl.id}
                thumb={mediumThumb(pl.thumb)}
                palette={paletteFor(pl.id)}
                composition={compositionFor(pl.id)}
                onOpen={() => go({ name: "playlist", id: pl.id })}
                onPlay={() => playFrom(pl.ids, 0, pl.title)}
              />
            ))}
          </div>
        </section>
      ) : (
        <section className="section">
          <div className="empty">
            <Waves />
            <div className="empty__title">Пока нет музыки</div>
            <div>Добавьте плейлист с YouTube или VK, либо импортируйте папку с файлами</div>
            <button className="btn btn--accent" style={{ marginTop: 16 }} onClick={() => go({ name: "settings" })}>
              В настройки
            </button>
          </div>
        </section>
      )}

      {recentIds.length > 0 && (
        <section className="section">
          <div className="section__head">
            <h2 className="section__title">Недавно игравшее</h2>
            <button className="link" onClick={() => go({ name: "collection" })}>
              Вся коллекция
            </button>
          </div>
          <Tracklist ids={recentIds} contextLabel="Недавно игравшее" />
        </section>
      )}
    </div>
  );
}