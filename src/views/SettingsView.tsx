import { useEffect, useState } from "react";
import { FolderPlus, RotateCcw, Volume2, Sparkles, Info, Keyboard, Link2, Trash2, Loader2, Database, Heart, ExternalLink } from "lucide-react";
import { YoutubeIcon, VkIcon, YandexIcon, DiscordIcon, SpotifyIcon, SoundCloudIcon } from "../components/icons";
import { ACCENTS, EQ_BANDS, EQ_PRESETS } from "../store/settings";
import { useSettings } from "../store/settings";
import type { BackgroundMode, Density, ThemeMode, VisualizerMode } from "../store/settings";
import { Segmented, Switch, Slider, Swatches, EqBand } from "../components/controls";
import { useLibrary } from "../store/library";
import { useToast } from "../store/toast";
import { useNav } from "../store/nav";
import { useDiscord } from "../store/discord";
import { usePlayer } from "../store/player";
import { appInfo, inTauri, scanMusicFolder, resolveYoutubePlaylist, youtubeLogin, youtubeLogout, resolveVkPlaylist, vkLogin, resolveYandexPlaylist, yandexLogin, yandexLogout, spotifyLogin, spotifyLogout, soundcloudLogin, soundcloudLogout, cacheInfo, clearCache, type AppInfo, type CacheInfo } from "../lib/tauri";
import { syncYandexPlaylists } from "../lib/yandex";
import { syncYoutubePlaylists } from "../lib/youtube";
import { syncVkPlaylists } from "../lib/vk";
import { syncSpotifyPlaylists } from "../lib/spotify";
import { syncSoundcloudPlaylists } from "../lib/soundcloud";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { pluralRu, formatBytes } from "../lib/format";

/** Where the "Поддержать" button sends people. Leave empty to show a hint
 *  instead. Set it to the project's donation page (Boosty, ДонатАлертс, …). */
const SUPPORT_URL = "https://donatex.gg/donate/magnetic";

export function SettingsView() {
  const s = useSettings();
  const setImported = useLibrary((st) => st.setImported);
  const youtubePlaylists = useLibrary((st) => st.youtubePlaylists);
  const addYoutubePlaylist = useLibrary((st) => st.addYoutubePlaylist);
  const removeYoutubePlaylist = useLibrary((st) => st.removeYoutubePlaylist);
  const vkPlaylists = useLibrary((st) => st.vkPlaylists);
  const addVkPlaylist = useLibrary((st) => st.addVkPlaylist);
  const removeVkPlaylist = useLibrary((st) => st.removeVkPlaylist);
  const showToast = useToast((st) => st.show);
  const go = useNav((st) => st.go);
  const discordKind = useDiscord((st) => st.kind);
  const discordDetail = useDiscord((st) => st.detail);
  const hasTrack = usePlayer((st) => Boolean(st.queue[st.index]));
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [ytUrl, setYtUrl] = useState("");
  const [ytBusy, setYtBusy] = useState(false);
  const [ytLoginBusy, setYtLoginBusy] = useState(false);
  const [cache, setCache] = useState<CacheInfo | null>(null);
  const [vkUrl, setVkUrl] = useState("");
  const [vkBusy, setVkBusy] = useState(false);
  const [vkLoginBusy, setVkLoginBusy] = useState(false);
  const [yaUrl, setYaUrl] = useState("");
  const [yaBusy, setYaBusy] = useState(false);
  const [yaLoginBusy, setYaLoginBusy] = useState(false);
  const yandexPlaylists = useLibrary((st) => st.yandexPlaylists);
  const addYandexPlaylist = useLibrary((st) => st.addYandexPlaylist);
  const removeYandexPlaylist = useLibrary((st) => st.removeYandexPlaylist);
  const [spBusy, setSpBusy] = useState(false);
  const [spLoginBusy, setSpLoginBusy] = useState(false);
  const [scBusy, setScBusy] = useState(false);
  const [scLoginBusy, setScLoginBusy] = useState(false);
  const spotifyPlaylists = useLibrary((st) => st.spotifyPlaylists);
  const removeSpotifyPlaylist = useLibrary((st) => st.removeSpotifyPlaylist);
  const soundcloudPlaylists = useLibrary((st) => st.soundcloudPlaylists);
  const removeSoundcloudPlaylist = useLibrary((st) => st.removeSoundcloudPlaylist);

  useEffect(() => {
    void appInfo().then(setInfo);
  }, []);

  useEffect(() => {
    if (inTauri) void cacheInfo(s.cacheLimitMb).then(setCache).catch(() => {});
  }, [s.cacheLimitMb]);

  const toggleDiscord = () => s.set({ discordRpc: !s.discordRpc });

  const clearCacheNow = async () => {
    const updated = await clearCache().catch(() => null);
    if (updated) setCache(updated);
    showToast("Кэш очищен");
  };

  const importYoutube = async () => {
    const url = ytUrl.trim();
    if (!url || ytBusy) return;
    if (!inTauri) {
      showToast("Импорт с YouTube работает в приложении, а не в браузере");
      return;
    }
    setYtBusy(true);
    try {
      const result = await resolveYoutubePlaylist(url);
      addYoutubePlaylist(result);
      setYtUrl("");
      showToast(
        `Добавлен «${result.title}» · ${result.tracks.length} ${pluralRu(result.tracks.length, "трек", "трека", "треков")}`,
      );
    } catch (error) {
      const message = typeof error === "string" ? error : "Не удалось получить плейлист с YouTube";
      showToast(message);
    } finally {
      setYtBusy(false);
    }
  };

  const pickCookies = async () => {
    if (!inTauri) {
      showToast("Выбор файла работает в приложении, а не в браузере");
      return;
    }
    const selected = await open({
      multiple: false,
      title: "Файл cookies.txt",
      filters: [{ name: "Cookies", extensions: ["txt"] }],
    }).catch(() => null);
    if (typeof selected === "string") {
      s.set({ ytCookies: selected });
      showToast("Файл cookies сохранён");
    }
  };

  const signIn = async () => {
    if (!inTauri) {
      showToast("Вход работает в приложении, а не в браузере");
      return;
    }
    setYtLoginBusy(true);
    try {
      const path = await youtubeLogin();
      s.set({ ytCookies: path, ytSynced: false });
      showToast("Вход выполнен — подхватываю ваши плейлисты…");
      void syncYoutube(path);
    } catch (error) {
      const message = typeof error === "string" ? error : "";
      showToast(/[А-Яа-яЁё]/.test(message) ? message : "Не удалось войти в YouTube");
    } finally {
      setYtLoginBusy(false);
    }
  };

  const signOut = async () => {
    await youtubeLogout().catch(() => undefined);
    s.set({ ytCookies: "", ytSynced: false });
    showToast("Вы вышли из YouTube");
  };

  /** Pulls every playlist of the signed-in YouTube account into the library. */
  const syncYoutube = async (cookies?: string) => {
    const path = cookies ?? s.ytCookies;
    if (!path || ytBusy) return;
    setYtBusy(true);
    try {
      const count = await syncYoutubePlaylists(path);
      showToast(
        `Подхвачено ${count} ${pluralRu(count, "плейлист", "плейлиста", "плейлистов")} с YouTube`,
      );
    } catch (error) {
      const message = typeof error === "string" ? error : "";
      showToast(/[А-Яа-яЁё]/.test(message) ? message : "Не удалось подхватить плейлисты");
    } finally {
      setYtBusy(false);
    }
  };

  const importVk = async () => {
    const link = vkUrl.trim();
    const token = s.vkToken.trim();
    if (!link || vkBusy) return;
    if (!inTauri) {
      showToast("Импорт из VK работает в приложении, а не в браузере");
      return;
    }
    if (!token) {
      showToast("Сначала вставьте токен доступа VK");
      return;
    }
    setVkBusy(true);
    try {
      const result = await resolveVkPlaylist(link, token, s.vkUserAgent || undefined);
      addVkPlaylist(result);
      setVkUrl("");
      showToast(
        `Добавлен «${result.title}» · ${result.tracks.length} ${pluralRu(result.tracks.length, "трек", "трека", "треков")}`,
      );
    } catch (error) {
      const message = typeof error === "string" ? error : "";
      const friendly = /[А-Яа-яЁё]/.test(message) || message.startsWith("VK") ? message : "Не удалось получить плейлист VK";
      showToast(friendly);
    } finally {
      setVkBusy(false);
    }
  };

  const vkSignIn = async () => {
    if (!inTauri) {
      showToast("Вход работает в приложении, а не в браузере");
      return;
    }
    setVkLoginBusy(true);
    try {
      const token = await vkLogin();
      s.set({ vkToken: token, vkSynced: false });
      showToast("Вход выполнен — подхватываю ваши плейлисты…");
      void syncVk(token);
    } catch (error) {
      const message = typeof error === "string" ? error.trim() : "";
      showToast(message ? `VK: ${message}` : "Не удалось войти в VK");
    } finally {
      setVkLoginBusy(false);
    }
  };

  const vkSignOut = () => {
    s.set({ vkToken: "", vkSynced: false });
    showToast("Вы вышли из VK");
  };

  /** Pulls every playlist of the signed-in VK account into the library. */
  const syncVk = async (token?: string) => {
    const value = token ?? s.vkToken;
    if (!value.trim() || vkBusy) return;
    setVkBusy(true);
    try {
      const count = await syncVkPlaylists(value, s.vkUserAgent || undefined);
      showToast(`Подхвачено ${count} ${pluralRu(count, "плейлист", "плейлиста", "плейлистов")} из VK`);
    } catch (error) {
      const message = typeof error === "string" ? error : "";
      showToast(/[А-Яа-яЁё]/.test(message) ? message : "Не удалось подхватить плейлисты");
    } finally {
      setVkBusy(false);
    }
  };

  const importYandex = async () => {
    const url = yaUrl.trim();
    if (!url || yaBusy) return;
    if (!inTauri) {
      showToast("Импорт с Яндекс Музыки работает в приложении, а не в браузере");
      return;
    }
    setYaBusy(true);
    try {
      const result = await resolveYandexPlaylist(url, s.yaCookies || undefined);
      addYandexPlaylist(result);
      setYaUrl("");
      showToast(
        `Добавлен «${result.title}» · ${result.tracks.length} ${pluralRu(result.tracks.length, "трек", "трека", "треков")}`,
      );
    } catch (error) {
      const message = typeof error === "string" ? error : "";
      showToast(/[А-Яа-яЁё]/.test(message) || message.startsWith("Яндекс") ? message : "Не удалось получить плейлист Яндекс Музыки");
    } finally {
      setYaBusy(false);
    }
  };

  const yaSignIn = async () => {
    if (!inTauri) {
      showToast("Вход работает в приложении, а не в браузере");
      return;
    }
    setYaLoginBusy(true);
    try {
      const path = await yandexLogin();
      s.set({ yaCookies: path, yaSynced: false });
      showToast("Вход выполнен — подхватываю ваши плейлисты…");
      void syncYandex(path);
    } catch (error) {
      const message = typeof error === "string" ? error : "";
      showToast(/[А-Яа-яЁё]/.test(message) ? message : "Не удалось войти в Яндекс Музыку");
    } finally {
      setYaLoginBusy(false);
    }
  };

  /** Pulls every playlist of the signed-in user into the library. */
  const syncYandex = async (cookies?: string) => {
    const path = cookies ?? s.yaCookies;
    if (!path || yaBusy) return;
    setYaBusy(true);
    try {
      const count = await syncYandexPlaylists(path);
      showToast(
        `Подхвачено ${count} ${pluralRu(count, "плейлист", "плейлиста", "плейлистов")} с Яндекс Музыки`,
      );
    } catch (error) {
      const message = typeof error === "string" ? error : "";
      showToast(/[А-Яа-яЁё]/.test(message) ? message : "Не удалось подхватить плейлисты");
    } finally {
      setYaBusy(false);
    }
  };

  const yaSignOut = async () => {
    await yandexLogout().catch(() => undefined);
    s.set({ yaCookies: "", yaSynced: false });
    showToast("Вы вышли из Яндекс Музыки");
  };

  const spSignIn = async () => {
    if (!inTauri) {
      showToast("Вход работает в приложении, а не в браузере");
      return;
    }
    setSpLoginBusy(true);
    try {
      const token = await spotifyLogin();
      s.set({ spotifyToken: token, spotifySynced: false });
      showToast("Вход выполнен — подхватываю ваши плейлисты…");
      void syncSpotify();
    } catch (error) {
      const message = typeof error === "string" ? error : "";
      showToast(/[А-Яа-яЁё]/.test(message) ? message : "Не удалось войти в Spotify");
    } finally {
      setSpLoginBusy(false);
    }
  };

  const syncSpotify = async (token?: string) => {
    const value = token ?? s.spotifyToken;
    if (!value.trim() || spBusy) return;
    setSpBusy(true);
    try {
      const count = await syncSpotifyPlaylists(value);
      showToast(`Подхвачено ${count} ${pluralRu(count, "плейлист", "плейлиста", "плейлистов")} из Spotify`);
    } catch (error) {
      const message = typeof error === "string" ? error : "";
      showToast(/[А-Яа-яЁё]/.test(message) ? message : "Не удалось подхватить плейлисты");
    } finally {
      setSpBusy(false);
    }
  };

  const spSignOut = async () => {
    await spotifyLogout().catch(() => undefined);
    s.set({ spotifyToken: "", spotifySynced: false });
    showToast("Вы вышли из Spotify");
  };

  const scSignIn = async () => {
    if (!inTauri) {
      showToast("Вход работает в приложении, а не в браузере");
      return;
    }
    setScLoginBusy(true);
    try {
      const token = await soundcloudLogin();
      s.set({ soundcloudToken: token, soundcloudSynced: false });
      showToast("Вход выполнен — подхватываю ваши плейлисты…");
      void syncSoundcloud();
    } catch (error) {
      const message = typeof error === "string" ? error : "";
      showToast(/[А-Яа-яЁё]/.test(message) ? message : "Не удалось войти в SoundCloud");
    } finally {
      setScLoginBusy(false);
    }
  };

  const syncSoundcloud = async (token?: string) => {
    const value = token ?? s.soundcloudToken;
    if (!value.trim() || scBusy) return;
    setScBusy(true);
    try {
      const count = await syncSoundcloudPlaylists(value);
      showToast(`Подхвачено ${count} ${pluralRu(count, "плейлист", "плейлиста", "плейлистов")} из SoundCloud`);
    } catch (error) {
      const message = typeof error === "string" ? error.trim() : "";
      showToast(message || "Не удалось подхватить плейлисты");
    } finally {
      setScBusy(false);
    }
  };

  const scSignOut = async () => {
    await soundcloudLogout().catch(() => undefined);
    s.set({ soundcloudToken: "", soundcloudSynced: false });
    showToast("Вы вышли из SoundCloud");
  };

  const importFolder = async () => {
    if (!inTauri) {
      showToast("Импорт папки работает в приложении, а не в браузере");
      return;
    }
    const selected = await open({ directory: true, multiple: false, title: "Папка с музыкой" }).catch(() => null);
    if (typeof selected !== "string") return;
    const found = (await scanMusicFolder(selected)) ?? [];
    setImported(selected, found);
    showToast(
      found.length
        ? `Добавлено ${found.length} ${pluralRu(found.length, "трек", "трека", "треков")}`
        : "В этой папке не нашлось аудиофайлов",
    );
  };

  const supportProject = async () => {
    if (!SUPPORT_URL) {
      showToast("Ссылка для поддержки ещё не настроена");
      return;
    }
    if (!inTauri) {
      window.open(SUPPORT_URL, "_blank", "noopener,noreferrer");
      return;
    }
    try {
      await openUrl(SUPPORT_URL);
    } catch {
      showToast("Не удалось открыть ссылку");
    }
  };

  const discordStatusText =
    discordKind === "connected"
      ? hasTrack
        ? "Подключено"
        : "Подключено — включите трек"
      : discordKind === "connecting"
        ? "Подключаюсь…"
        : discordKind === "not-running"
          ? "Discord не запущен — подключусь автоматически"
          : discordKind === "invalid-id"
            ? "Discord отклонил приложение"
            : discordKind === "unconfigured"
              ? "Интеграция не настроена"
              : discordKind === "error"
                ? "Не удалось обновить активность"
                : "Выключено";

  return (
    <div className="view__inner settings">
      <div className="section">
        <h1 className="section__title">Настройки</h1>
        <div className="section__sub">Оформление, звук и данные. Всё сохраняется между запусками</div>
      </div>

      <section className="panel">
        <header className="panel__head">
          <Sparkles size={18} />
          <h2>Оформление</h2>
        </header>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">Тема</div>
            <div className="setting-hint">Светлая, тёмная или как в системе</div>
          </div>
          <Segmented<ThemeMode>
            value={s.theme}
            onChange={(theme) => s.set({ theme })}
            options={[
              { value: "dark", label: "Тёмная" },
              { value: "light", label: "Светлая" },
              { value: "system", label: "Системная" },
            ]}
          />
        </div>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">Акцент</div>
            <div className="setting-hint">Цвет сигнала и активных элементов</div>
          </div>
          <Swatches value={s.accent} onChange={(accent) => s.set({ accent })} colors={ACCENTS} />
        </div>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">Плотность</div>
            <div className="setting-hint">Как много помещается на экране</div>
          </div>
          <Segmented<Density>
            value={s.density}
            onChange={(density) => s.set({ density })}
            options={[
              { value: "compact", label: "Компактно" },
              { value: "cozy", label: "Обычно" },
              { value: "roomy", label: "Просторно" },
            ]}
          />
        </div>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">Скругления</div>
            <div className="setting-hint">Радиус карточек и кнопок</div>
          </div>
          <Slider value={s.radius} min={4} max={22} step={1} onChange={(radius) => s.set({ radius })} format={(v) => `${v}px`} />
        </div>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">Фон</div>
            <div className="setting-hint">Нейтральный или с лёгкой подсветкой</div>
          </div>
          <Segmented<BackgroundMode>
            value={s.background}
            onChange={(background) => s.set({ background })}
            options={[
              { value: "solid", label: "Нейтральный" },
              { value: "ambient", label: "Атмосфера" },
            ]}
          />
        </div>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">Снег</div>
            <div className="setting-hint">Мелкие точки, медленно падающие по всему интерфейсу</div>
          </div>
          <Switch checked={s.snow} onChange={(snow) => s.set({ snow })} label="Снег" />
        </div>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">Визуализатор</div>
            <div className="setting-hint">Как показывать сигнал</div>
          </div>
          <Segmented<VisualizerMode>
            value={s.visualizer}
            onChange={(visualizer) => s.set({ visualizer })}
            options={[
              { value: "wave", label: "Волна" },
              { value: "bars", label: "Полосы" },
              { value: "off", label: "Выкл" },
            ]}
          />
        </div>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">Меньше движения</div>
            <div className="setting-hint">Отключить анимации и переходы</div>
          </div>
          <Switch checked={s.reduceMotion} onChange={(reduceMotion) => s.set({ reduceMotion })} label="Меньше движения" />
        </div>
      </section>

      <section className="panel">
        <header className="panel__head">
          <DiscordIcon size={18} />
          <h2>Discord</h2>
        </header>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">Активность в Discord</div>
            <div className="setting-hint">
              Текущий трек, исполнитель, обложка и прогресс — как в Spotify. Общее приложение Magnetic уже
              встроено, создавать своё не нужно.
            </div>
            <div className={`discord-status is-${discordKind}`} title={discordDetail || undefined} aria-live="polite">
              {discordStatusText}
            </div>
          </div>
          <Switch checked={s.discordRpc} onChange={toggleDiscord} label="Активность в Discord" />
        </div>
      </section>

      <section className="panel">
        <header className="panel__head">
          <Volume2 size={18} />
          <h2>Воспроизведение</h2>
        </header>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">Скорость</div>
            <div className="setting-hint">Темп воспроизведения</div>
          </div>
          <Slider value={s.speed} min={0.8} max={1.3} step={0.05} onChange={(speed) => s.set({ speed })} format={(v) => `${v.toFixed(2)}×`} />
        </div>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">Плавные переходы</div>
            <div className="setting-hint">Плавно наращивать и гасить звук</div>
          </div>
          <Switch checked={s.smooth} onChange={(smooth) => s.set({ smooth })} label="Плавные переходы" />
        </div>

        <div className="setting-row setting-row--stack">
          <div className="setting-head">
            <div className="setting-text">
              <div className="setting-label">Эквалайзер</div>
              <div className="setting-hint">10 полос, −12…+12 дБ. Двойной клик по полосе сбрасывает её</div>
            </div>
            <Switch checked={s.eqEnabled} onChange={(eqEnabled) => s.set({ eqEnabled })} label="Эквалайзер" />
          </div>

          <Segmented<string>
            value={s.eqPreset}
            onChange={(id) => s.applyPreset(id)}
            options={[{ value: "custom", label: "Свой" }, ...EQ_PRESETS.map((p) => ({ value: p.id, label: p.name }))]}
          />

          <div className={`eq${s.eqEnabled ? "" : " is-dim"}`}>
            {EQ_BANDS.map((freq, i) => (
              <EqBand key={freq} freq={freq} value={s.eqGains[i] ?? 0} onChange={(v) => s.setGain(i, v)} />
            ))}
          </div>
        </div>
      </section>

      <section className="panel">
        <header className="panel__head">
          <YoutubeIcon size={18} />
          <h2>YouTube</h2>
        </header>

        <div className="setting-row setting-row--stack">
          <div className="setting-text">
            <div className="setting-label">Плейлист по ссылке</div>
            <div className="setting-hint">
              Вставьте ссылку на плейлист или отдельное видео с youtube.com — треки появятся в коллекции. Для
              загрузки нужен установленный yt-dlp.
            </div>
          </div>
          <div className="linkrow">
            <Link2 size={18} />
            <input
              type="url"
              className="input"
              placeholder="https://www.youtube.com/playlist?list=…"
              value={ytUrl}
              onChange={(e) => setYtUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void importYoutube();
              }}
              spellCheck={false}
            />
            <button className="btn btn--accent" onClick={importYoutube} disabled={ytBusy || !ytUrl.trim()}>
              {ytBusy ? <Loader2 size={18} className="spin" /> : <YoutubeIcon size={18} />}
              {ytBusy ? "Загружаю…" : "Добавить"}
            </button>
          </div>
        </div>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">Вход в YouTube</div>
            <div className="setting-hint">
              Нужен для видео, где YouTube просит подтвердить, что вы не бот. Откроется окно входа — войдите
              в свой аккаунт, и Magnetic сохранит куки сама.
            </div>
          </div>
          <div className="linkrow">
            <span className="ytlist__meta">{s.ytCookies ? "вы вошли" : "не выполнен"}</span>
            <button className="btn btn--accent" onClick={signIn} disabled={ytLoginBusy}>
              {ytLoginBusy ? <Loader2 size={18} className="spin" /> : <YoutubeIcon size={18} />}
              {ytLoginBusy ? "Ожидаю вход…" : s.ytCookies ? "Войти заново" : "Войти"}
            </button>
            {s.ytCookies ? (
              <>
                <button className="btn" onClick={() => void syncYoutube()} disabled={ytBusy}>
                  {ytBusy ? <Loader2 size={18} className="spin" /> : <YoutubeIcon size={18} />}
                  Подхватить мои плейлисты
                </button>
                <button className="btn" onClick={signOut}>
                  Выйти
                </button>
              </>
            ) : null}
            <button className="btn" onClick={pickCookies} title="Указать готовый файл cookies.txt">
              Файл…
            </button>
          </div>
        </div>

        {youtubePlaylists.length > 0 && (
          <div className="ytlist">
            {youtubePlaylists.map((pl) => (
              <div className="ytlist__row" key={pl.id}>
                <span className="ytlist__title" title={pl.title}>
                  {pl.title}
                </span>
                <span className="ytlist__meta">
                  {pl.uploader} · {pl.tracks.length} {pluralRu(pl.tracks.length, "трек", "трека", "треков")}
                </span>
                <div className="ytlist__actions">
                  <button
                    className="btn"
                    style={{ height: 30, padding: "0 12px" }}
                    onClick={() => go({ name: "playlist", id: pl.id })}
                  >
                    Открыть
                  </button>
                  <button className="iconbtn" aria-label="Удалить плейлист" onClick={() => removeYoutubePlaylist(pl.id)}>
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="panel">
        <header className="panel__head">
          <VkIcon size={18} />
          <h2>VK</h2>
        </header>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">Вход</div>
            <div className="setting-hint">
              Войдите в VK — Magnetic сохранит токен сама и подхватит ваши плейлисты. Пароль нигде не
              хранится.
            </div>
          </div>
          <div className="linkrow">
            <span className="ytlist__meta">{s.vkToken ? "вы вошли" : "не выполнен"}</span>
            <button className="btn btn--accent" onClick={vkSignIn} disabled={vkLoginBusy}>
              {vkLoginBusy ? <Loader2 size={18} className="spin" /> : <VkIcon size={18} />}
              {vkLoginBusy ? "Ожидаю вход…" : s.vkToken ? "Войти заново" : "Войти"}
            </button>
            {s.vkToken ? (
              <>
                <button className="btn" onClick={() => void syncVk()} disabled={vkBusy}>
                  {vkBusy ? <Loader2 size={18} className="spin" /> : <VkIcon size={18} />}
                  Подхватить мои плейлисты
                </button>
                <button className="btn" onClick={vkSignOut}>
                  Выйти
                </button>
              </>
            ) : null}
          </div>
        </div>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">Токен доступа</div>
            <div className="setting-hint">
              Токен приложения <b>с доступом к музыке</b> (например, Kate Mobile), не токен VK ID. Пароль не
              требуется. Токен хранится только у вас на диске.
            </div>
          </div>
          <div className="linkrow">
            <Link2 size={18} />
            <input
              type="password"
              className="input"
              placeholder="vk1.a…"
              value={s.vkToken}
              onChange={(e) => s.set({ vkToken: e.target.value })}
              spellCheck={false}
              autoComplete="off"
            />
          </div>
        </div>

        <div className="setting-row setting-row--stack">
          <div className="setting-text">
            <div className="setting-label">Плейлист по ссылке</div>
            <div className="setting-hint">
              Вставьте ссылку вида https://vk.com/music/playlist/-123_456 — треки появятся в коллекции.
            </div>
          </div>
          <div className="linkrow">
            <Link2 size={18} />
            <input
              type="url"
              className="input"
              placeholder="https://vk.com/music/playlist/…"
              value={vkUrl}
              onChange={(e) => setVkUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void importVk();
              }}
              spellCheck={false}
            />
            <button className="btn btn--accent" onClick={importVk} disabled={vkBusy || !vkUrl.trim()}>
              {vkBusy ? <Loader2 size={18} className="spin" /> : <VkIcon size={18} />}
              {vkBusy ? "Загружаю…" : "Добавить"}
            </button>
          </div>
        </div>

        <div className="setting-row setting-row--stack">
          <div className="setting-text">
            <div className="setting-label">User-Agent</div>
            <div className="setting-hint">
              Обычно можно не трогать. Если VK отвечает ошибкой авторизации — вставьте UA того клиента,
              где получен токен.
            </div>
          </div>
          <div className="linkrow">
            <input
              className="input"
              placeholder="VKAndroidApp/…"
              value={s.vkUserAgent}
              onChange={(e) => s.set({ vkUserAgent: e.target.value })}
              spellCheck={false}
            />
          </div>
        </div>

        {vkPlaylists.length > 0 && (
          <div className="ytlist">
            {vkPlaylists.map((pl) => (
              <div className="ytlist__row" key={pl.id}>
                <span className="ytlist__title" title={pl.title}>
                  {pl.title}
                </span>
                <span className="ytlist__meta">
                  VK · {pl.tracks.length} {pluralRu(pl.tracks.length, "трек", "трека", "треков")}
                </span>
                <div className="ytlist__actions">
                  <button
                    className="btn"
                    style={{ height: 30, padding: "0 12px" }}
                    onClick={() => go({ name: "playlist", id: pl.id })}
                  >
                    Открыть
                  </button>
                  <button className="iconbtn" aria-label="Удалить плейлист" onClick={() => removeVkPlaylist(pl.id)}>
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="panel">
        <header className="panel__head">
          <YandexIcon size={18} />
          <h2>Яндекс Музыка</h2>
        </header>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">Вход</div>
            <div className="setting-hint">
              Нужен для ваших плейлистов и треков. Откроется окно входа Яндекса — Magnetic сохранит куки
              сама, пароль нигде не хранится. После входа все ваши плейлисты подхватятся автоматически.
            </div>
          </div>
          <div className="linkrow">
            <span className="ytlist__meta">{s.yaCookies ? "вы вошли" : "не выполнен"}</span>
            <button className="btn btn--accent" onClick={yaSignIn} disabled={yaLoginBusy}>
              {yaLoginBusy ? <Loader2 size={18} className="spin" /> : <YandexIcon size={18} />}
              {yaLoginBusy ? "Ожидаю вход…" : s.yaCookies ? "Войти заново" : "Войти"}
            </button>
            {s.yaCookies ? (
              <>
                <button className="btn" onClick={() => void syncYandex()} disabled={yaBusy}>
                  {yaBusy ? <Loader2 size={18} className="spin" /> : <YandexIcon size={18} />}
                  Подхватить мои плейлисты
                </button>
                <button className="btn" onClick={yaSignOut}>
                  Выйти
                </button>
              </>
            ) : null}
          </div>
        </div>

        <div className="setting-row setting-row--stack">
          <div className="setting-text">
            <div className="setting-label">Плейлист по ссылке</div>
            <div className="setting-hint">
              Вставьте ссылку вида https://music.yandex.ru/users/…/playlists/… — треки появятся в коллекции.
              Для большинства плейлистов нужен вход.
            </div>
          </div>
          <div className="linkrow">
            <Link2 size={18} />
            <input
              type="url"
              className="input"
              placeholder="https://music.yandex.ru/users/…/playlists/…"
              value={yaUrl}
              onChange={(e) => setYaUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void importYandex();
              }}
              spellCheck={false}
            />
            <button className="btn btn--accent" onClick={importYandex} disabled={yaBusy || !yaUrl.trim()}>
              {yaBusy ? <Loader2 size={18} className="spin" /> : <YandexIcon size={18} />}
              {yaBusy ? "Загружаю…" : "Добавить"}
            </button>
          </div>
        </div>

        {yandexPlaylists.length > 0 && (
          <div className="ytlist">
            {yandexPlaylists.map((pl) => (
              <div className="ytlist__row" key={pl.id}>
                <span className="ytlist__title" title={pl.title}>
                  {pl.title}
                </span>
                <span className="ytlist__meta">
                  {pl.owner} · {pl.tracks.length} {pluralRu(pl.tracks.length, "трек", "трека", "треков")}
                </span>
                <div className="ytlist__actions">
                  <button
                    className="btn"
                    style={{ height: 30, padding: "0 12px" }}
                    onClick={() => go({ name: "playlist", id: pl.id })}
                  >
                    Открыть
                  </button>
                  <button className="iconbtn" aria-label="Удалить плейлист" onClick={() => removeYandexPlaylist(pl.id)}>
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="panel">
        <header className="panel__head">
          <SpotifyIcon size={18} />
          <h2>Spotify</h2>
        </header>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">Вход</div>
            <div className="setting-hint">
              Откроется окно входа Spotify — после входа все ваши плейлисты подхватятся автоматически.
              Воспроизведение треков Spotify недоступно через API, импортируются метаданные и обложки.
            </div>
          </div>
          <div className="linkrow">
            <span className="ytlist__meta">{s.spotifyToken ? "вы вошли" : "не выполнен"}</span>
            <button className="btn btn--accent" onClick={spSignIn} disabled={spLoginBusy}>
              {spLoginBusy ? <Loader2 size={18} className="spin" /> : <SpotifyIcon size={18} />}
              {spLoginBusy ? "Ожидаю вход…" : s.spotifyToken ? "Войти заново" : "Войти"}
            </button>
            {s.spotifyToken ? (
              <>
                <button className="btn" onClick={() => void syncSpotify()} disabled={spBusy}>
                  {spBusy ? <Loader2 size={18} className="spin" /> : <SpotifyIcon size={18} />}
                  Подхватить мои плейлисты
                </button>
                <button className="btn" onClick={spSignOut}>
                  Выйти
                </button>
              </>
            ) : null}
          </div>
        </div>

        {spotifyPlaylists.length > 0 && (
          <div className="ytlist">
            {spotifyPlaylists.map((pl) => (
              <div className="ytlist__row" key={pl.id}>
                <span className="ytlist__title" title={pl.title}>
                  {pl.title}
                </span>
                <span className="ytlist__meta">
                  {pl.owner} · {pl.tracks.length} {pluralRu(pl.tracks.length, "трек", "трека", "треков")}
                </span>
                <div className="ytlist__actions">
                  <button
                    className="btn"
                    style={{ height: 30, padding: "0 12px" }}
                    onClick={() => go({ name: "playlist", id: pl.id })}
                  >
                    Открыть
                  </button>
                  <button className="iconbtn" aria-label="Удалить плейлист" onClick={() => removeSpotifyPlaylist(pl.id)}>
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="panel">
        <header className="panel__head">
          <SoundCloudIcon size={18} />
          <h2>SoundCloud</h2>
        </header>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">Вход</div>
            <div className="setting-hint">
              Откроется окно входа SoundCloud — после входа все ваши плейлисты подхватятся автоматически.
            </div>
          </div>
          <div className="linkrow">
            <span className="ytlist__meta">{s.soundcloudToken ? "вы вошли" : "не выполнен"}</span>
            <button className="btn btn--accent" onClick={scSignIn} disabled={scLoginBusy}>
              {scLoginBusy ? <Loader2 size={18} className="spin" /> : <SoundCloudIcon size={18} />}
              {scLoginBusy ? "Ожидаю вход…" : s.soundcloudToken ? "Войти заново" : "Войти"}
            </button>
            {s.soundcloudToken ? (
              <>
                <button className="btn" onClick={() => void syncSoundcloud()} disabled={scBusy}>
                  {scBusy ? <Loader2 size={18} className="spin" /> : <SoundCloudIcon size={18} />}
                  Подхватить мои плейлисты
                </button>
                <button className="btn" onClick={scSignOut}>
                  Выйти
                </button>
              </>
            ) : null}
          </div>
        </div>

        {soundcloudPlaylists.length > 0 && (
          <div className="ytlist">
            {soundcloudPlaylists.map((pl) => (
              <div className="ytlist__row" key={pl.id}>
                <span className="ytlist__title" title={pl.title}>
                  {pl.title}
                </span>
                <span className="ytlist__meta">
                  {pl.owner} · {pl.tracks.length} {pluralRu(pl.tracks.length, "трек", "трека", "треков")}
                </span>
                <div className="ytlist__actions">
                  <button
                    className="btn"
                    style={{ height: 30, padding: "0 12px" }}
                    onClick={() => go({ name: "playlist", id: pl.id })}
                  >
                    Открыть
                  </button>
                  <button className="iconbtn" aria-label="Удалить плейлист" onClick={() => removeSoundcloudPlaylist(pl.id)}>
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="panel">
        <header className="panel__head">
          <Database size={18} />
          <h2>Память</h2>
        </header>

        <div className="setting-row setting-row--stack">
          <div className="setting-text">
            <div className="setting-label">Кэш скачанных треков</div>
            <div className="setting-hint">
              Треки с YouTube и VK хранятся на диске, чтобы играть мгновенно. Лимит не даёт им забить
              память — самые старые удаляются сами.
            </div>
          </div>
          <Segmented<number>
            value={s.cacheLimitMb}
            onChange={(cacheLimitMb) => s.set({ cacheLimitMb })}
            options={[
              { value: 256, label: "256 МБ" },
              { value: 1024, label: "1 ГБ" },
              { value: 2048, label: "2 ГБ" },
              { value: 0, label: "Без лимита" },
            ]}
          />
        </div>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">Сейчас занято</div>
            <div className="setting-hint">
              {cache
                ? `${formatBytes(cache.bytes)} · ${cache.count} ${pluralRu(cache.count, "трек", "трека", "треков")}`
                : "…"}
            </div>
          </div>
          <button className="btn" onClick={clearCacheNow} disabled={!cache || cache.bytes === 0}>
            <Trash2 size={18} />
            Очистить
          </button>
        </div>
      </section>

      <section className="panel">
        <header className="panel__head">
          <FolderPlus size={18} />
          <h2>Данные</h2>
        </header>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">Импорт папки</div>
            <div className="setting-hint">Просканировать папку на диске и добавить аудиофайлы</div>
          </div>
          <button className="btn" onClick={importFolder}>
            <FolderPlus size={18} />
            Выбрать папку
          </button>
        </div>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">Сбросить оформление</div>
            <div className="setting-hint">Вернуть тему, акцент и плотность по умолчанию</div>
          </div>
          <button className="btn" onClick={() => s.reset()}>
            <RotateCcw size={18} />
            Сбросить
          </button>
        </div>
      </section>

      <section className="panel">
        <header className="panel__head">
          <Keyboard size={18} />
          <h2>Горячие клавиши</h2>
        </header>
        <div className="keys">
          {[
            ["Пробел", "Играть или пауза"],
            ["← / →", "Перемотка на 5 секунд"],
            ["Shift + ← / →", "Предыдущий или следующий трек"],
            ["↑ / ↓", "Громкость"],
            ["Ctrl + K", "Поиск"],
          ].map(([keys, action]) => (
            <div className="keys__row" key={keys}>
              <span className="keycap">{keys}</span>
              <span className="keys__action">{action}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="panel">
        <header className="panel__head">
          <Heart size={18} />
          <h2>Поддержать</h2>
        </header>
        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">Поддержать проект</div>
            <div className="setting-hint">
              Magnetic бесплатный и без рекламы. Если хочется отблагодарить автора — это очень приятно и
              помогает проекту жить дальше.
            </div>
          </div>
          <button
            className="btn btn--accent"
            onClick={supportProject}
            title={SUPPORT_URL ? undefined : "Ссылка для поддержки ещё не задана"}
          >
            {SUPPORT_URL ? <ExternalLink size={18} /> : <Heart size={18} />}
            Поддержать
          </button>
        </div>
      </section>

      <section className="panel">
        <header className="panel__head">
          <Info size={18} />
          <h2>О приложении</h2>
        </header>
        <div className="about">
          <div>
            <span className="about__k">Версия</span>
            <span className="about__v mono">{info?.version ?? "0.1.0"}</span>
          </div>
          <div>
            <span className="about__k">Платформа</span>
            <span className="about__v mono">
              {info ? `${info.platform} · ${info.arch}` : "браузер"}
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}
