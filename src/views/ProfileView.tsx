import { useEffect, useState } from "react";
import { Crown, Loader2, UserMinus, UserPlus, UserRound, Users } from "lucide-react";
import {
  amIFollowing,
  followUser,
  getProfile,
  listFollowers,
  listFollowing,
  registerView,
  socialReady,
  unfollowUser,
  type ProfileListItem,
  type PublicProfile,
} from "../lib/api";
import { peekSession } from "../lib/supabase";
import { MediaCard } from "../components/MediaCard";
import { compositionFor, paletteFor } from "../components/CoverArt";
import { getPlayInfo } from "../data/registry";
import { mediumThumb } from "../lib/thumbs";
import { loadSharedPlaylists } from "../lib/shared";
import { usePlayer } from "../store/player";
import { useNav } from "../store/nav";
import { useToast } from "../store/toast";
import { pluralRu } from "../lib/format";
import { isOwner } from "../lib/owner";
import type { SharedPlaylistView } from "../store/social";

type Lists = { followers: ProfileListItem[]; following: ProfileListItem[] };

/** A full-page view of someone else's profile: header card, counters and the
 *  playlists they have opened up for everyone. */
export function ProfileView({ username }: { username: string }) {
  const go = useNav((s) => s.go);
  const showToast = useToast((s) => s.show);
  const playFrom = usePlayer((s) => s.playFrom);
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [lists, setLists] = useState<Lists | null>(null);
  const [playlists, setPlaylists] = useState<SharedPlaylistView[] | null>(null);
  const [following, setFollowing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // undefined → still checking who is signed in, null → signed out.
  const [meId, setMeId] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    void peekSession()
      .then((session) => {
        if (alive) setMeId(session?.user?.id ?? null);
      })
      .catch(() => {
        if (alive) setMeId(null);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    setProfile(null);
    setLists(null);
    setPlaylists(null);
    setFollowing(false);
    setFailed(false);
    void (async () => {
      const p = await getProfile(username).catch(() => null);
      if (!alive) return;
      if (!p) {
        setFailed(true);
        return;
      }
      setProfile(p);
      const [f, g, mine, pls] = await Promise.all([
        listFollowers(p.id).catch(() => []),
        listFollowing(p.id).catch(() => []),
        amIFollowing(p.id).catch(() => false),
        loadSharedPlaylists(p.id, p.username).catch(() => [] as SharedPlaylistView[]),
      ]);
      if (!alive) return;
      setLists({ followers: f, following: g });
      setFollowing(mine);
      setPlaylists(pls);
    })();
    return () => {
      alive = false;
    };
  }, [username]);

  // Count the visit (deduped per viewer per day) once we know who is signed in,
  // so opening someone else's profile bumps their view counter.
  useEffect(() => {
    if (!socialReady || !profile || meId === undefined) return;
    if (meId && meId === profile.id) return;
    let alive = true;
    void registerView(profile.username)
      .then((total) => {
        if (alive) setProfile((cur) => (cur ? { ...cur, views: total } : cur));
      })
      .catch(() => {
        // Counting views is best-effort; a failure shouldn't break the page.
      });
    return () => {
      alive = false;
    };
  }, [profile?.id, meId]);

  const toggle = async () => {
    if (!profile || busy) return;
    const was = following;
    setBusy(true);
    setFollowing(!was);
    try {
      if (was) await unfollowUser(profile.id);
      else await followUser(profile.id);
      const [f, g] = await Promise.all([
        listFollowers(profile.id).catch(() => []),
        listFollowing(profile.id).catch(() => []),
      ]);
      setLists({ followers: f, following: g });
    } catch (error) {
      setFollowing(was);
      showToast(error instanceof Error ? error.message : "Не удалось изменить подписку");
    } finally {
      setBusy(false);
    }
  };

  if (!socialReady) {
    return (
      <div className="view__inner">
        <div className="empty">
          <Users />
          <div className="empty__title">Соцсеть не настроена</div>
        </div>
      </div>
    );
  }

  if (failed) {
    return (
      <div className="view__inner">
        <div className="empty">
          <UserRound />
          <div className="empty__title">Профиль не найден</div>
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="view__inner">
        <div className="people__loading">
          <Loader2 size={20} className="spin" />
        </div>
      </div>
    );
  }

  const name = profile.displayName || profile.username;
  const initial = name.trim().charAt(0).toUpperCase() || "?";
  const isMe = meId != null && meId === profile.id;

  return (
    <div className="view__inner">
      <div className="cabinet__profile">
        <div className="cabinet__banner" aria-hidden />
        <div className="cabinet__body">
          <div className="cabinet__portrait">
            <div
              className="cabinet__avatar"
              style={{
                width: 96,
                height: 96,
                fontSize: profile.avatarUrl ? undefined : 96 * 0.42,
                background: profile.avatarUrl ? undefined : `hsl(${profile.hue} 42% 42%)`,
              }}
              aria-hidden
            >
              {profile.avatarUrl ? <img src={profile.avatarUrl} alt="" /> : initial}
            </div>
          </div>
          <div className="cabinet__identity">
            <div className="cabinet__name-row">
              <span className="cabinet__name-text">{name}</span>
              {isOwner(profile.username) && (
                <Crown className="cabinet__crown" size={18} fill="currentColor" strokeWidth={0} aria-hidden />
              )}
            </div>
            <span className="cabinet__handle">
              <span aria-hidden>@</span>
              <span className="cabinet__user-text">{profile.username}</span>
            </span>
          </div>
          <div className="cabinet__social">
            <div className="cabinet__social-item">
              <span className="cabinet__social-v mono">
                {lists ? lists.followers.length : "—"}
              </span>
              <span className="cabinet__social-k">
                {pluralRu(
                  lists?.followers.length ?? 0,
                  "подписчик",
                  "подписчика",
                  "подписчиков",
                )}
              </span>
            </div>
            <div className="cabinet__social-item">
              <span className="cabinet__social-v mono">
                {lists ? lists.following.length : "—"}
              </span>
              <span className="cabinet__social-k">подписки</span>
            </div>
            <div className="cabinet__social-item">
              <span className="cabinet__social-v mono">{profile.views}</span>
              <span className="cabinet__social-k">
                {pluralRu(profile.views, "просмотр", "просмотра", "просмотров")}
              </span>
            </div>
          </div>
        </div>
        <div className="cabinet__meta">
          <span className={`cabinet__bio-text${profile.bio ? "" : " is-empty"}`}>
            {profile.bio || "Без описания"}
          </span>
        </div>
        <div className="profile__actions">
          {isMe ? (
            <span className="people__you">это вы</span>
          ) : (
            <button
              type="button"
              className={`btn profile__follow${following ? " is-following" : ""}`}
              onClick={() => void toggle()}
              disabled={busy}
            >
              {busy ? (
                <Loader2 size={16} className="spin" />
              ) : following ? (
                <UserMinus size={16} />
              ) : (
                <UserPlus size={16} />
              )}
              {following ? "Отписаться" : "Подписаться"}
            </button>
          )}
        </div>
      </div>

      <section className="section">
        <div className="section__head">
          <h2 className="section__title">Плейлисты</h2>
          {playlists && playlists.length > 0 && (
            <span className="section__sub">
              {playlists.length}{" "}
              {pluralRu(playlists.length, "плейлист", "плейлиста", "плейлистов")}
            </span>
          )}
        </div>
        {!playlists ? (
          <div className="people__loading">
            <Loader2 size={18} className="spin" />
          </div>
        ) : playlists.length === 0 ? (
          <div className="people__none">Пока нет открытых плейлистов</div>
        ) : (
          <div className="grid">
            {playlists.map((pl) => (
              <MediaCard
                key={pl.id}
                title={pl.title}
                subtitle={`${pl.trackIds.length} ${pluralRu(pl.trackIds.length, "трек", "трека", "треков")}`}
                seed={pl.id}
                thumb={mediumThumb(getPlayInfo(pl.trackIds[0] ?? "")?.thumb)}
                palette={paletteFor(pl.id)}
                composition={compositionFor(pl.id)}
                onOpen={() => go({ name: "playlist", id: pl.id })}
                onPlay={() => pl.trackIds.length && playFrom(pl.trackIds, 0, pl.title)}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
