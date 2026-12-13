import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  Loader2,
  Music,
  Info,
  Link2,
  Camera,
  Crown,
  KeyRound,
  LogOut,
  Pencil,
  X,
} from "lucide-react";
import { YoutubeIcon, VkIcon, YandexIcon, SpotifyIcon, SoundCloudIcon } from "../components/icons";
import { useProfile } from "../store/profile";
import { useLibrary } from "../store/library";
import { usePlayer } from "../store/player";
import { useSettings } from "../store/settings";
import { useToast } from "../store/toast";
import { allEntries } from "../data/registry";
import {
  appInfo,
  cacheInfo,
  inTauri,
  vkLogin,
  yandexLogin,
  yandexLogout,
  youtubeLogin,
  youtubeLogout,
  spotifyLogin,
  spotifyLogout,
  soundcloudLogin,
  soundcloudLogout,
  type AppInfo,
  type CacheInfo,
} from "../lib/tauri";
import { formatBytes, pluralRu } from "../lib/format";
import { makeAvatar } from "../lib/avatar";
import { syncYandexPlaylists } from "../lib/yandex";
import { syncYoutubePlaylists } from "../lib/youtube";
import { syncVkPlaylists } from "../lib/vk";
import { syncSpotifyPlaylists } from "../lib/spotify";
import { syncSoundcloudPlaylists } from "../lib/soundcloud";
import {
  claimUsername,
  getFollowCounts,
  getProfile,
  normalizeUsername,
  saveProfileMeta,
  socialReady,
  usernameStatus,
  type UsernameStatus,
} from "../lib/api";
import { isOwner } from "../lib/owner";
import { authMessage, signOut } from "../lib/auth";
import { setAuthIntent } from "../lib/authIntent";
import { peekSession } from "../lib/supabase";

type Draft = { name: string; username: string; bio: string; avatar: string };
type NameState = UsernameStatus | "idle" | "checking";

const nameHint: Record<NameState, string> = {
  idle: "",
  checking: "проверяю…",
  ok: "свободен",
  taken: "занят",
  reserved: "зарезервирован",
  invalid: "3–24 символа: a–z, 0–9, _",
};

function Avatar({
  name,
  hue,
  avatar,
  size = 64,
}: {
  name: string;
  hue: number;
  avatar?: string;
  size?: number;
}) {
  const initial = name.trim().charAt(0).toUpperCase() || "?";
  return (
    <div
      className={`cabinet__avatar${avatar ? " has-photo" : ""}`}
      style={{
        width: size,
        height: size,
        fontSize: avatar ? undefined : size * 0.42,
        background: avatar ? undefined : `hsl(${hue} 42% 42%)`,
      }}
      aria-hidden
    >
      {avatar ? <img src={avatar} alt="" /> : initial}
    </div>
  );
}

export function CabinetView() {
  const profile = useProfile();
  const username = profile.username ?? "";
  const displayName = profile.name ?? "";
  const bio = profile.bio ?? "";
  const library = useLibrary();
  const settings = useSettings();
  const showToast = useToast((s) => s.show);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [cache, setCache] = useState<CacheInfo | null>(null);
  const [yaBusy, setYaBusy] = useState(false);
  const [ytBusy, setYtBusy] = useState(false);
  const [vkBusy, setVkBusy] = useState(false);
  const [spBusy, setSpBusy] = useState(false);
  const [scBusy, setScBusy] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [views, setViews] = useState<number | null>(null);
  const [followCounts, setFollowCounts] = useState<{ followers: number; following: number } | null>(
    null,
  );
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [nameState, setNameState] = useState<NameState>("idle");
  const [draft, setDraft] = useState<Draft>({ name: "", username: "", bio: "", avatar: "" });
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [accountKnown, setAccountKnown] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const avatarInput = useRef<HTMLInputElement>(null);
  const claimedName = useRef("");

  useEffect(() => {
    void appInfo().then(setInfo);
  }, []);

  useEffect(() => {
    if (!socialReady) return;
    let alive = true;
    void peekSession()
      .then((session) => {
        if (!alive) return;
        setAccountEmail(
          session?.user && !session.user.is_anonymous ? (session.user.email ?? null) : null,
        );
      })
      .catch(() => {
        if (alive) setAccountEmail(null);
      })
      .finally(() => {
        if (alive) setAccountKnown(true);
      });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (inTauri) void cacheInfo(settings.cacheLimitMb).then(setCache).catch(() => {});
  }, [settings.cacheLimitMb]);

  // Pull the public view counter for the claimed username, and remember the
  // last name the server actually accepted so a rejected attempt can snap back.
  useEffect(() => {
    const name = username.trim().toLowerCase();
    if (!socialReady || name.length < 3) {
      setViews(null);
      setFollowCounts(null);
      return;
    }
    let alive = true;
    void getProfile(name)
      .then((p) => {
        if (!alive) return;
        setViews(p?.views ?? null);
        if (p && !claimedName.current) claimedName.current = p.username;
        if (!p) {
          setFollowCounts(null);
          return;
        }
        void getFollowCounts(p.id)
          .then((counts) => {
            if (alive) setFollowCounts(counts);
          })
          .catch(() => {
            if (alive) setFollowCounts(null);
          });
      })
      .catch(() => {
        if (alive) {
          setViews(null);
          setFollowCounts(null);
        }
      });
    return () => {
      alive = false;
    };
  }, [username]);

  // While editing, check the drafted username so Save can be blocked early.
  useEffect(() => {
    if (!editing) return;
    const name = normalizeUsername(draft.username);
    if (name.length === 0 || name === username.trim().toLowerCase()) {
      setNameState("ok");
      return;
    }
    if (name.length < 3) {
      setNameState("invalid");
      return;
    }
    setNameState("checking");
    let alive = true;
    const timer = setTimeout(() => {
      void usernameStatus(name)
        .then((status) => {
          if (alive) setNameState(status);
        })
        .catch(() => {
          if (alive) setNameState("idle");
        });
    }, 350);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [editing, draft.username, username]);

  const trackCount = allEntries().length;
  const playlistCount =
    library.userPlaylists.length + library.youtubePlaylists.length + library.vkPlaylists.length + library.yandexPlaylists.length;

  const pickAvatar = () => avatarInput.current?.click();

  const onAvatarPicked = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/") || file.type === "image/svg+xml") {
      showToast("Выберите картинку в PNG, JPEG, WebP или GIF");
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      showToast("Фото слишком большое — до 20 МБ");
      return;
    }
    setAvatarBusy(true);
    try {
      const data = await makeAvatar(file);
      setDraft((d) => ({ ...d, avatar: data }));
    } catch {
      showToast("Не удалось обработать это изображение");
    } finally {
      setAvatarBusy(false);
    }
  };

  const startEdit = () => {
    setDraft({ name: displayName, username, bio, avatar: profile.avatar ?? "" });
    setNameState("idle");
    setEditing(true);
  };

  const cancelEdit = () => {
    setEditing(false);
    setNameState("idle");
  };

  const saveProfile = async () => {
    if (saving) return;
    const name = draft.name.replace(/\s+/g, " ").trim().slice(0, 32);
    const wanted = normalizeUsername(draft.username);
    const nextBio = draft.bio.replace(/\s+/g, " ").trim().slice(0, 160);
    if (!name) {
      showToast("Введите имя");
      return;
    }
    const nextUsername = wanted || claimedName.current || username.trim().toLowerCase();
    const changing = wanted.length > 0 && wanted !== username.trim().toLowerCase();
    setSaving(true);
    try {
      if (changing) {
        // The server is the source of truth: refuse before touching anything.
        const status = await usernameStatus(wanted);
        if (status !== "ok") {
          setNameState(status);
          showToast(
            status === "reserved"
              ? "Это имя зарезервировано"
              : status === "taken"
                ? "Этот юзернейм уже занят"
                : "Недопустимый юзернейм",
          );
          return;
        }
        const claim = await claimUsername(wanted, {
          displayName: name,
          hue: profile.hue,
          avatarUrl: draft.avatar || null,
          bio: nextBio,
        });
        claimedName.current = claim.username;
        setViews(claim.views);
      } else if (socialReady && nextUsername.length >= 3) {
        await saveProfileMeta({
          displayName: name,
          hue: profile.hue,
          avatarUrl: draft.avatar || null,
          bio: nextBio,
        });
      }
      profile.setName(name);
      profile.setUsername(nextUsername);
      profile.setBio(nextBio);
      profile.setAvatar(draft.avatar);
      showToast("Профиль сохранён");
      setEditing(false);
      setNameState("idle");
    } catch (error) {
      // Nothing is committed when the server refuses the change.
      showToast(error instanceof Error ? error.message : "Не удалось сохранить профиль");
    } finally {
      setSaving(false);
    }
  };

  const yaSignIn = async () => {
    if (!inTauri) return showToast("Вход работает в приложении, а не в браузере");
    setYaBusy(true);
    try {
      const path = await yandexLogin();
      settings.set({ yaCookies: path, yaSynced: false });
      try {
        const count = await syncYandexPlaylists(path);
        showToast(
          `Вход выполнен — подхвачено ${count} ${pluralRu(count, "плейлист", "плейлиста", "плейлистов")}`,
        );
      } catch (error) {
        const message = typeof error === "string" ? error.trim() : "";
        showToast(message ? `SoundCloud: ${message}` : "Вход выполнен — плейлисты подхватятся позже");
      }
    } catch (error) {
      const message = typeof error === "string" ? error : "";
      showToast(/[А-Яа-яЁё]/.test(message) ? message : "Не удалось войти в Яндекс Музыку");
    } finally {
      setYaBusy(false);
    }
  };

  const yaSignOut = async () => {
    await yandexLogout().catch(() => undefined);
    settings.set({ yaCookies: "", yaSynced: false });
    showToast("Вы вышли из Яндекс Музыки");
  };

  const ytSignIn = async () => {
    if (!inTauri) return showToast("Вход работает в приложении, а не в браузере");
    setYtBusy(true);
    try {
      const path = await youtubeLogin();
      settings.set({ ytCookies: path, ytSynced: false });
      try {
        const count = await syncYoutubePlaylists(path);
        showToast(
          `Вход выполнен — подхвачено ${count} ${pluralRu(count, "плейлист", "плейлиста", "плейлистов")}`,
        );
      } catch (error) {
        const message = typeof error === "string" ? error.trim() : "";
        showToast(message ? `SoundCloud: ${message}` : "Вход выполнен — плейлисты подхватятся позже");
      }
    } catch (error) {
      const message = typeof error === "string" ? error : "";
      showToast(/[А-Яа-яЁё]/.test(message) ? message : "Не удалось войти в YouTube");
    } finally {
      setYtBusy(false);
    }
  };

  const ytSignOut = async () => {
    await youtubeLogout().catch(() => undefined);
    settings.set({ ytCookies: "", ytSynced: false });
    showToast("Вы вышли из YouTube");
  };

  const vkSignIn = async () => {
    if (!inTauri) return showToast("Вход работает в приложении, а не в браузере");
    setVkBusy(true);
    try {
      const token = await vkLogin();
      settings.set({ vkToken: token, vkSynced: false });
      try {
        const count = await syncVkPlaylists(token, settings.vkUserAgent || undefined);
        showToast(
          `Вход выполнен — подхвачено ${count} ${pluralRu(count, "плейлист", "плейлиста", "плейлистов")}`,
        );
      } catch {
        showToast("Вход выполнен — плейлисты подхватятся при следующем запуске");
      }
    } catch (error) {
      const message = typeof error === "string" ? error.trim() : "";
      showToast(message ? `VK: ${message}` : "Не удалось войти в VK");
    } finally {
      setVkBusy(false);
    }
  };

  const vkSignOut = () => {
    settings.set({ vkToken: "", vkSynced: false });
    showToast("Вы вышли из VK");
  };

  const spSignIn = async () => {
    if (!inTauri) return showToast("Вход работает в приложении, а не в браузере");
    setSpBusy(true);
    try {
      const token = await spotifyLogin();
      settings.set({ spotifyToken: token, spotifySynced: false });
      try {
        const count = await syncSpotifyPlaylists(token);
        showToast(
          `Вход выполнен — подхвачено ${count} ${pluralRu(count, "плейлист", "плейлиста", "плейлистов")}`,
        );
      } catch {
        showToast("Вход выполнен — плейлисты подхватятся при следующем запуске");
      }
    } catch (error) {
      const message = typeof error === "string" ? error.trim() : "";
      showToast(message ? `Spotify: ${message}` : "Не удалось войти в Spotify");
    } finally {
      setSpBusy(false);
    }
  };

  const spSignOut = async () => {
    await spotifyLogout().catch(() => undefined);
    settings.set({ spotifyToken: "", spotifySynced: false });
    showToast("Вы вышли из Spotify");
  };

  const scSignIn = async () => {
    if (!inTauri) return showToast("Вход работает в приложении, а не в браузере");
    setScBusy(true);
    try {
      const token = await soundcloudLogin();
      settings.set({ soundcloudToken: token, soundcloudSynced: false });
      try {
        const count = await syncSoundcloudPlaylists(token);
        showToast(
          `Вход выполнен — подхвачено ${count} ${pluralRu(count, "плейлист", "плейлиста", "плейлистов")}`,
        );
      } catch {
        showToast("Вход выполнен — плейлисты подхватятся при следующем запуске");
      }
    } catch (error) {
      const message = typeof error === "string" ? error.trim() : "";
      showToast(message ? `SoundCloud: ${message}` : "Не удалось войти в SoundCloud");
    } finally {
      setScBusy(false);
    }
  };

  const scSignOut = async () => {
    await soundcloudLogout().catch(() => undefined);
    settings.set({ soundcloudToken: "", soundcloudSynced: false });
    showToast("Вы вышли из SoundCloud");
  };

  const startLinking = () => {
    if (accountEmail) return;
    setAuthIntent("link");
    // Keep the local profile intact: onboarding prefills it and only adds
    // the email, password and server-side row.
    useProfile.setState({ onboarded: false });
  };

  const signOutAccount = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await signOut();
      usePlayer.getState().pause();
      setAuthIntent("signin");
      useProfile.setState({
        name: "",
        username: "",
        avatar: "",
        bio: "",
        hue: 210,
        onboarded: false,
      });
      showToast("Вы вышли из аккаунта");
    } catch (error) {
      showToast(authMessage(error));
      setSigningOut(false);
    }
  };

  const wantedUsername = normalizeUsername(draft.username);
  const usernameChanged = wantedUsername !== username.trim().toLowerCase();
  const nameBlocked = usernameChanged && wantedUsername.length > 0 && nameState !== "ok";
  const canSave = !saving && draft.name.trim().length > 0 && !nameBlocked;

  return (
    <div className="view__inner cabinet">
      <section className="cabinet__profile">
        <div className="cabinet__banner" aria-hidden />
        <div className="cabinet__actions">
          {editing ? (
            <>
              <button
                type="button"
                className="iconbtn"
                onClick={cancelEdit}
                disabled={saving}
                aria-label="Отменить редактирование"
                title="Отменить"
              >
                <X size={18} />
              </button>
              <button
                type="button"
                className="cabinet__save"
                onClick={() => void saveProfile()}
                disabled={!canSave}
              >
                {saving ? <Loader2 size={15} className="spin" /> : null}
                Сохранить
              </button>
            </>
          ) : (
            <button
              type="button"
              className="iconbtn"
              onClick={startEdit}
              aria-label="Редактировать профиль"
              title="Редактировать профиль"
            >
              <Pencil size={18} />
            </button>
          )}
        </div>
        <div className="cabinet__body">
          <div className="cabinet__portrait">
            {editing ? (
              <button
                type="button"
                className="cabinet__portrait-btn"
                onClick={pickAvatar}
                disabled={avatarBusy}
                aria-label="Сменить фото профиля"
                title="Сменить фото"
              >
                <Avatar
                  name={draft.name || "Гость"}
                  hue={profile.hue}
                  avatar={draft.avatar}
                  size={96}
                />
                <span className="cabinet__portrait-overlay" aria-hidden>
                  {avatarBusy ? <Loader2 size={20} className="spin" /> : <Camera size={20} />}
                </span>
              </button>
            ) : (
              <Avatar
                name={displayName || "Гость"}
                hue={profile.hue}
                avatar={profile.avatar}
                size={96}
              />
            )}
          </div>
          <div className="cabinet__identity">
            <div className="cabinet__name-row">
              {editing ? (
                <input
                  className="cabinet__name"
                  aria-label="Ваше имя"
                  placeholder="Имя"
                  size={Math.max(8, draft.name.length + 1)}
                  value={draft.name}
                  maxLength={32}
                  onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && canSave) void saveProfile();
                  }}
                  spellCheck={false}
                />
              ) : (
                <span className="cabinet__name-text">{displayName || "Гость"}</span>
              )}
              {isOwner(username) ? (
                <Crown
                  className="cabinet__crown"
                  size={18}
                  fill="currentColor"
                  strokeWidth={0}
                  aria-hidden
                />
              ) : null}
            </div>
            <label className="cabinet__handle">
              <span aria-hidden>@</span>
              {editing ? (
                <input
                  className="cabinet__user"
                  aria-label="Юзернейм"
                  placeholder="username"
                  size={Math.min(24, Math.max(6, draft.username.length || 8))}
                  value={draft.username}
                  maxLength={24}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, username: e.target.value.replace(/\s/g, "") }))
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && canSave) void saveProfile();
                  }}
                  spellCheck={false}
                />
              ) : (
                <span className="cabinet__user-text">{username || "username"}</span>
              )}
              {editing && nameHint[nameState] ? (
                <span
                  className={`cabinet__user-hint cabinet__user-hint--${
                    nameState === "ok"
                      ? "ok"
                      : nameState === "checking" || nameState === "idle"
                        ? "wait"
                        : "bad"
                  }`}
                >
                  {nameHint[nameState]}
                </span>
              ) : null}
            </label>
          </div>
          <div className="cabinet__social">
            <div className="cabinet__social-item">
              <span className="cabinet__social-v mono">
                {followCounts ? followCounts.followers : "—"}
              </span>
              <span className="cabinet__social-k">
                {followCounts === null
                  ? "подписчики"
                  : pluralRu(followCounts.followers, "подписчик", "подписчика", "подписчиков")}
              </span>
            </div>
            <div className="cabinet__social-item">
              <span className="cabinet__social-v mono">
                {followCounts ? followCounts.following : "—"}
              </span>
              <span className="cabinet__social-k">подписки</span>
            </div>
            <div className="cabinet__social-item">
              <span className="cabinet__social-v mono">{views ?? "—"}</span>
              <span className="cabinet__social-k">
                {views === null ? "просмотры" : pluralRu(views, "просмотр", "просмотра", "просмотров")}
              </span>
            </div>
          </div>
        </div>
        <div className="cabinet__meta">
          {editing ? (
            <input
              className="cabinet__bio"
              aria-label="О себе"
              placeholder="Добавьте пару слов о себе"
              value={draft.bio}
              maxLength={160}
              onChange={(e) => setDraft((d) => ({ ...d, bio: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && canSave) void saveProfile();
              }}
              spellCheck={false}
            />
          ) : (
            <span className={`cabinet__bio-text${bio ? "" : " is-empty"}`}>
              {bio || "Добавьте пару слов о себе"}
            </span>
          )}
        </div>
        <input
          ref={avatarInput}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
          hidden
          onChange={onAvatarPicked}
        />
      </section>

      {socialReady ? (
        <section className="panel">
          <header className="panel__head">
            <KeyRound size={18} />
            <h2>Аккаунт</h2>
          </header>
          <div className="setting-row">
            <div className="setting-text">
              <div className="setting-label">
                {!accountKnown ? "Проверяю…" : accountEmail || "Профиль на этом устройстве"}
              </div>
              <div className="setting-hint">
                {accountEmail
                  ? "Вход по почте и паролю. Библиотека остаётся на этом компьютере."
                  : "Добавьте почту и пароль, чтобы входить с других устройств."}
              </div>
            </div>
            <div className="linkrow">
              {accountEmail ? (
                <button className="btn" onClick={() => void signOutAccount()} disabled={signingOut}>
                  {signingOut ? <Loader2 size={16} className="spin" /> : <LogOut size={16} />}
                  {signingOut ? "Выходим…" : "Выйти"}
                </button>
              ) : (
                <button
                  className="btn btn--accent"
                  onClick={startLinking}
                  disabled={!accountKnown}
                >
                  Привязать почту
                </button>
              )}
            </div>
          </div>
        </section>
      ) : null}

      <section className="panel">
        <header className="panel__head">
          <Music size={18} />
          <h2>Ваша библиотека</h2>
        </header>
        <div className="cabinet__stats">
          <div className="cabinet__stat">
            <span className="cabinet__stat-v mono">{trackCount}</span>
            <span className="cabinet__stat-k">{pluralRu(trackCount, "трек", "трека", "треков")}</span>
          </div>
          <div className="cabinet__stat">
            <span className="cabinet__stat-v mono">{playlistCount}</span>
            <span className="cabinet__stat-k">{pluralRu(playlistCount, "плейлист", "плейлиста", "плейлистов")}</span>
          </div>
          <div className="cabinet__stat">
            <span className="cabinet__stat-v mono">{library.liked.length}</span>
            <span className="cabinet__stat-k">в любимых</span>
          </div>
          <div className="cabinet__stat">
            <span className="cabinet__stat-v mono">{cache ? formatBytes(cache.bytes) : "…"}</span>
            <span className="cabinet__stat-k">занято кэшем</span>
          </div>
        </div>
      </section>

      <section className="panel">
        <header className="panel__head">
          <Link2 size={18} />
          <h2>Подключённые сервисы</h2>
        </header>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">
              <YandexIcon size={16} /> Яндекс Музыка
            </div>
            <div className="setting-hint">Вход открывает доступ к вашим плейлистам</div>
          </div>
          <div className="linkrow">
            <span className="ytlist__meta">{settings.yaCookies ? "вы вошли" : "не выполнен"}</span>
            <button className="btn btn--accent" onClick={yaSignIn} disabled={yaBusy}>
              {yaBusy ? <Loader2 size={18} className="spin" /> : <YandexIcon size={18} />}
              {yaBusy ? "Ожидаю вход…" : settings.yaCookies ? "Войти заново" : "Войти"}
            </button>
            {settings.yaCookies ? (
              <button className="btn" onClick={yaSignOut}>
                Выйти
              </button>
            ) : null}
          </div>
        </div>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">
              <YoutubeIcon size={16} /> YouTube
            </div>
            <div className="setting-hint">Вход нужен для видео, где YouTube просит подтверждение</div>
          </div>
          <div className="linkrow">
            <span className="ytlist__meta">{settings.ytCookies ? "вы вошли" : "не выполнен"}</span>
            <button className="btn btn--accent" onClick={ytSignIn} disabled={ytBusy}>
              {ytBusy ? <Loader2 size={18} className="spin" /> : <YoutubeIcon size={18} />}
              {ytBusy ? "Ожидаю вход…" : settings.ytCookies ? "Войти заново" : "Войти"}
            </button>
            {settings.ytCookies ? (
              <button className="btn" onClick={ytSignOut}>
                Выйти
              </button>
            ) : null}
          </div>
        </div>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">
              <VkIcon size={16} /> VK
            </div>
            <div className="setting-hint">Вход открывает доступ к вашим плейлистам и музыке</div>
          </div>
          <div className="linkrow">
            <span className="ytlist__meta">{settings.vkToken ? "вы вошли" : "не выполнен"}</span>
            <button className="btn btn--accent" onClick={vkSignIn} disabled={vkBusy}>
              {vkBusy ? <Loader2 size={18} className="spin" /> : <VkIcon size={18} />}
              {vkBusy ? "Ожидаю вход…" : settings.vkToken ? "Войти заново" : "Войти"}
            </button>
            {settings.vkToken ? (
              <button className="btn" onClick={vkSignOut}>
                Выйти
              </button>
            ) : null}
          </div>
        </div>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">
              <SpotifyIcon size={16} /> Spotify
            </div>
            <div className="setting-hint">Вход открывает доступ к вашим плейлистам (метаданные)</div>
          </div>
          <div className="linkrow">
            <span className="ytlist__meta">{settings.spotifyToken ? "вы вошли" : "не выполнен"}</span>
            <button className="btn btn--accent" onClick={spSignIn} disabled={spBusy}>
              {spBusy ? <Loader2 size={18} className="spin" /> : <SpotifyIcon size={18} />}
              {spBusy ? "Ожидаю вход…" : settings.spotifyToken ? "Войти заново" : "Войти"}
            </button>
            {settings.spotifyToken ? (
              <button className="btn" onClick={spSignOut}>
                Выйти
              </button>
            ) : null}
          </div>
        </div>

        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-label">
              <SoundCloudIcon size={16} /> SoundCloud
            </div>
            <div className="setting-hint">Вход открывает доступ к вашим плейлистам</div>
          </div>
          <div className="linkrow">
            <span className="ytlist__meta">{settings.soundcloudToken ? "вы вошли" : "не выполнен"}</span>
            <button className="btn btn--accent" onClick={scSignIn} disabled={scBusy}>
              {scBusy ? <Loader2 size={18} className="spin" /> : <SoundCloudIcon size={18} />}
              {scBusy ? "Ожидаю вход…" : settings.soundcloudToken ? "Войти заново" : "Войти"}
            </button>
            {settings.soundcloudToken ? (
              <button className="btn" onClick={scSignOut}>
                Выйти
              </button>
            ) : null}
          </div>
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
            <span className="about__v mono">{info ? `${info.platform} · ${info.arch}` : "браузер"}</span>
          </div>
        </div>
      </section>
    </div>
  );
}
