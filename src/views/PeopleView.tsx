import { useEffect, useState, type CSSProperties } from "react";
import { Crown, Loader2, Search, Users } from "lucide-react";
import { searchProfiles, socialReady, type ProfileListItem } from "../lib/api";
import { isOwner } from "../lib/owner";
import { useNav } from "../store/nav";
import peopleIdle from "../assets/people-idle.png";

/** A round avatar for lists and cards. Mirrors the cabinet's own avatar look. */
function MiniAvatar({
  name,
  hue,
  avatar,
  size = 44,
}: {
  name: string;
  hue: number;
  avatar?: string | null;
  size?: number;
}) {
  const initial = name.trim().charAt(0).toUpperCase() || "?";
  return (
    <span
      className={`user-av${avatar ? " has-photo" : ""}`}
      style={{
        width: size,
        height: size,
        fontSize: avatar ? undefined : size * 0.42,
        background: avatar ? undefined : `hsl(${hue} 42% 42%)`,
      }}
      aria-hidden
    >
      {avatar ? <img src={avatar} alt="" /> : initial}
    </span>
  );
}

function UserRow({
  user,
  onClick,
  delay = 0,
}: {
  user: ProfileListItem;
  onClick: () => void;
  delay?: number;
}) {
  return (
    <button
      type="button"
      className="user-row"
      onClick={onClick}
      style={{ "--d": `${delay}ms` } as CSSProperties}
    >
      <MiniAvatar name={user.displayName || user.username} hue={user.hue} avatar={user.avatarUrl} />
      <span className="user-row__text">
        <span className="user-row__line">
          <span className="user-row__name">{user.displayName || user.username}</span>
          {isOwner(user.username) && (
            <Crown className="user-row__crown" size={13} fill="currentColor" strokeWidth={0} aria-hidden />
          )}
        </span>
        <span className="user-row__handle">@{user.username}</span>
      </span>
    </button>
  );
}

export function PeopleView() {
  const go = useNav((s) => s.go);
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");
  const [results, setResults] = useState<ProfileListItem[] | null>(null);
  const [searching, setSearching] = useState(false);
  // Держим панель результатов в DOM ещё чуть-чуть, чтобы она успела уехать с анимацией.
  const [resultsMounted, setResultsMounted] = useState(false);

  useEffect(() => {
    if (term) {
      setResultsMounted(true);
      return;
    }
    const timer = setTimeout(() => setResultsMounted(false), 200);
    return () => clearTimeout(timer);
  }, [term]);

  // Debounce so typing doesn't hammer the search endpoint.
  useEffect(() => {
    const timer = setTimeout(() => setTerm(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!term) return;
    let alive = true;
    setSearching(true);
    void searchProfiles(term)
      .then((rows) => {
        if (alive) setResults(rows);
      })
      .catch(() => {
        if (alive) setResults([]);
      })
      .finally(() => {
        if (alive) setSearching(false);
      });
    return () => {
      alive = false;
    };
  }, [term]);

  const openProfile = (username: string) => go({ name: "profile", id: username });

  const renderList = (items: ProfileListItem[] | null, emptyText: string) => (
    <div className="people__list">
      {items === null ? (
        <div className="people__loading">
          <Loader2 size={18} className="spin" />
        </div>
      ) : items.length === 0 ? (
        <div className="people__none">{emptyText}</div>
      ) : (
        items.map((u, i) => (
          <UserRow key={u.id} user={u} delay={Math.min(i, 12) * 22} onClick={() => openProfile(u.username)} />
        ))
      )}
    </div>
  );

  return (
    <div className="view__inner people">
      <header className="people__head">
        <h1 className="people__title">Люди</h1>
        <label className="people__search">
          <Search size={16} aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск по имени или @нику"
            spellCheck={false}
            aria-label="Поиск пользователей"
          />
          {searching ? <Loader2 size={15} className="spin" /> : null}
        </label>
      </header>

      {!socialReady ? (
        <div className="empty">
          <Users />
          <div className="empty__title">Соцсеть не настроена</div>
        </div>
      ) : term || resultsMounted ? (
        <section className={`panel${term ? "" : " is-leaving"}`}>
          <header className="panel__head">
            <Search size={18} />
            <h2>Результаты</h2>
          </header>
          {renderList(results, `Никого не нашли по «${term}»`)}
        </section>
      ) : (
        <div className="people__idle">
          <div className="people__idle-art">
            <img
              className="people__idle-gif"
              src={peopleIdle}
              alt=""
              loading="lazy"
            />
            <p className="people__idle-text">Поищем кого-то?</p>
          </div>
        </div>
      )}
    </div>
  );
}
