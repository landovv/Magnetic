import { peekSession } from "./supabase";

/**
 * Magnetic social layer — client draft for Supabase (free tier).
 *
 * Configured through `.env` (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY).
 * The database side lives in `supabase/schema.sql` and
 * `supabase/02_usernames.sql`.
 *
 * Built on `fetch` against Supabase's PostgREST + RPC endpoints. The public
 * functions are the stable surface; the transport can later be swapped for
 * `@supabase/supabase-js` without touching callers.
 *
 * Usernames are guaranteed unique by the database (case-insensitive), so a
 * client-side check is only for UX — the RPC is what actually reserves a name.
 */

const baseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/+$/, "") ?? "";
const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ?? "";

/** True once the project URL and publishable/anon key are configured. */
export const socialReady = Boolean(baseUrl && anonKey);

export class SocialError extends Error {
  /** Postgres / PostgREST error code when the server reported one. */
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = "SocialError";
    this.code = code;
  }
}

export type PublicProfile = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  hue: number;
  bio: string;
  views: number;
  createdAt: string;
};

type RawStats = { views: number } | { views: number }[] | null;

type RawProfile = {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  hue: number;
  bio: string;
  created_at: string;
  profile_stats?: RawStats;
};

async function rest<T>(path: string, init?: RequestInit): Promise<T> {
  if (!socialReady) {
    throw new SocialError(
      "Соцсеть не настроена: задайте VITE_SUPABASE_URL и VITE_SUPABASE_ANON_KEY",
    );
  }
  const session = await peekSession().catch(() => null);
  const token = session?.access_token ?? anonKey;
  const res = await fetch(`${baseUrl}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    let code: string | undefined;
    let message = res.statusText;
    try {
      const body = (await res.json()) as { code?: string; message?: string };
      code = body.code;
      if (body.message) message = body.message;
    } catch {
      // keep the status text
    }
    throw new SocialError(`Supabase ${res.status}: ${message}`, code);
  }
  if (res.status === 204) return undefined as T;
  // Writes answered with `Prefer: return=minimal` (and some RPCs) come back
  // with an empty body, which `res.json()` would choke on.
  const text = await res.text();
  return text ? (JSON.parse(text) as T) : (undefined as T);
}

function viewsOf(stats: RawStats | undefined): number {
  if (Array.isArray(stats)) return stats[0]?.views ?? 0;
  return stats?.views ?? 0;
}

function toProfile(row: RawProfile): PublicProfile {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    hue: row.hue,
    bio: row.bio ?? "",
    views: viewsOf(row.profile_stats),
    createdAt: row.created_at,
  };
}

/** Mirrors the database rule: lower-case, latin letters/digits/underscore, 3..24. */
export function normalizeUsername(input: string): string {
  return input.trim().toLowerCase().replace(/[^a-z0-9_]/g, "");
}

/** Reads a public profile by username, or null when it does not exist. */
export async function getProfile(username: string): Promise<PublicProfile | null> {
  const query = [
    `username=eq.${encodeURIComponent(normalizeUsername(username))}`,
    "select=id,username,display_name,avatar_url,hue,bio,created_at,profile_stats(views)",
    "limit=1",
  ].join("&");
  const rows = await rest<RawProfile[]>(`profiles?${query}`);
  return rows[0] ? toProfile(rows[0]) : null;
}

/** The public bits of a profile, used to greet a returning user before sign-in. */
export type ProfilePreview = {
  username: string;
  displayName: string;
  avatarUrl: string | null;
  hue: number;
};

type RawPreview = {
  username: string;
  display_name: string;
  avatar_url: string | null;
  hue: number;
};

/**
 * The public profile behind an email, so the sign-in screen can greet someone
 * by their avatar, name and @handle before they type a password. Null when no
 * account matches. Needs `supabase/05_profile_preview.sql` on the server.
 *
 * ⚠️ This lets an anonymous caller turn an email into an account. That is an
 * enumeration vector — keep it only if linking an address to a profile is OK.
 */
export async function lookupProfileByEmail(email: string): Promise<ProfilePreview | null> {
  const clean = email.trim().toLowerCase();
  if (!clean) return null;
  const row = await rest<RawPreview | RawPreview[] | null>("rpc/profile_preview_by_email", {
    method: "POST",
    body: JSON.stringify({ p_email: clean }),
  });
  const one = Array.isArray(row) ? row[0] : row;
  if (!one) return null;
  return {
    username: one.username,
    displayName: one.display_name,
    avatarUrl: one.avatar_url,
    hue: one.hue,
  };
}

export type UsernameStatus = "ok" | "taken" | "reserved" | "invalid";

/**
 * Why a username can or cannot be used: "ok", "taken", "reserved" or
 * "invalid". Used by the profile editor to block Save with a clear reason.
 */
export async function usernameStatus(username: string): Promise<UsernameStatus> {
  return rest<UsernameStatus>("rpc/username_status", {
    method: "POST",
    body: JSON.stringify({ p_username: normalizeUsername(username) }),
  });
}

/**
 * Checks whether a username is well-formed, not reserved and still free.
 * UX only — `claimUsername` is the authoritative, race-safe reservation.
 */
export async function isUsernameAvailable(username: string): Promise<boolean> {
  const name = normalizeUsername(username);
  if (name.length < 3) return false;
  return rest<boolean>("rpc/username_available", {
    method: "POST",
    body: JSON.stringify({ p_username: name }),
  });
}

export type ProfileMeta = {
  displayName?: string;
  hue?: number;
  avatarUrl?: string | null;
  bio?: string;
};

/** Patches the signed-in user's own profile row (RLS allows owner updates). */
async function updateProfile(id: string, meta: ProfileMeta): Promise<void> {
  const body: Record<string, unknown> = {};
  if (meta.displayName !== undefined) body.display_name = meta.displayName;
  if (meta.hue !== undefined) body.hue = meta.hue;
  if (meta.avatarUrl !== undefined) body.avatar_url = meta.avatarUrl;
  if (meta.bio !== undefined) body.bio = meta.bio;
  if (!Object.keys(body).length) return;
  await rest(`profiles?id=eq.${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

/**
 * Patches the signed-in user's own profile through the current session, without
 * the caller having to know the row id. Silently does nothing when no row
 * exists yet (a PATCH simply matches zero rows) — the next `claimUsername`
 * fills it in.
 */
export async function saveProfileMeta(meta: ProfileMeta): Promise<void> {
  if (!Object.keys(meta).length) return;
  const session = await peekSession().catch(() => null);
  const id = session?.user?.id;
  if (!id) throw new SocialError("Нужен вход в аккаунт", "28000");
  await updateProfile(id, meta);
}

/** The signed-in user's own profile row, or null when it has not been claimed. */
export async function getMyProfile(): Promise<PublicProfile | null> {
  const session = await peekSession().catch(() => null);
  const id = session?.user?.id;
  if (!id) return null;
  const query = [
    `id=eq.${encodeURIComponent(id)}`,
    "select=id,username,display_name,avatar_url,hue,bio,created_at,profile_stats(views)",
    "limit=1",
  ].join("&");
  const rows = await rest<RawProfile[]>(`profiles?${query}`);
  return rows[0] ? toProfile(rows[0]) : null;
}

/**
 * Reserves a username for the signed-in user (creates the profile row on the
 * first call). Needs an authenticated session, including a legacy anonymous
 * one from an older install. Throws SocialError("…занят", "23505") when taken.
 * Optional meta fills display name, hue and avatar in the same step.
 */
export async function claimUsername(
  username: string,
  meta?: ProfileMeta,
): Promise<PublicProfile> {
  const name = normalizeUsername(username);
  try {
    const row = await rest<RawProfile | RawProfile[]>("rpc/claim_username", {
      method: "POST",
      body: JSON.stringify({ p_username: name }),
    });
    const profile = toProfile(Array.isArray(row) ? row[0] : row);
    if (meta) await updateProfile(profile.id, meta);
    return profile;
  } catch (error) {
    if (error instanceof SocialError) {
      if (error.code === "23505") throw new SocialError("Этот юзернейм уже занят", "23505");
      if (error.code === "22023") throw new SocialError("Недопустимый юзернейм", "22023");
      if (error.code === "P0001") throw new SocialError("Это имя зарезервировано", "P0001");
      if (
        error.code === "28000" ||
        error.code === "42501" ||
        error.code === "PGRST301" ||
        /permission denied|jwt|unauthorized/i.test(error.message)
      ) {
        throw new SocialError("Нужен вход в аккаунт", "28000");
      }
    }
    throw error;
  }
}

/** Registers a profile view (deduped per viewer per day) and returns the total. */
export async function registerView(username: string, viewerKey?: string): Promise<number> {
  return rest<number>("rpc/register_profile_view", {
    method: "POST",
    body: JSON.stringify({
      p_username: normalizeUsername(username),
      p_viewer_key: viewerKey ?? localViewerKey(),
    }),
  });
}

const INSTALL_KEY = "magnetic.installId";

/** A stable, anonymous per-install id used to dedupe views. Not tied to an account. */
export function localViewerKey(): string {
  let id = localStorage.getItem(INSTALL_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(INSTALL_KEY, id);
  }
  return id;
}

// ---------- followers & following ----------

/** A lightweight public profile used in user lists (search, followers, following). */
export type ProfileListItem = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  hue: number;
};

type RawListItem = {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  hue: number;
};

const LIST_FIELDS = "id,username,display_name,avatar_url,hue";

function toListItem(row: RawListItem): ProfileListItem {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    hue: row.hue,
  };
}

/** The signed-in account id, or null when nobody is signed in. */
async function myAccountId(): Promise<string | null> {
  const session = await peekSession().catch(() => null);
  return session?.user?.id ?? null;
}

/**
 * Case-insensitive search over usernames and display names. Empty query → [].
 * Wildcards and PostgREST's `or=` punctuation are stripped from the term so a
 * stray `,` or `*` can't change the shape of the request.
 */
export async function searchProfiles(query: string, limit = 24): Promise<ProfileListItem[]> {
  const term = query.trim().replace(/[(),*%\\]/g, "");
  if (!term) return [];
  const pat = encodeURIComponent(`*${term}*`);
  const filter = `or=(username.ilike.${pat},display_name.ilike.${pat})`;
  const rows = await rest<RawListItem[]>(
    `profiles?${filter}&select=${LIST_FIELDS}&order=username.asc&limit=${limit}`,
  );
  return rows.map(toListItem);
}

/** Follower and following totals for a profile. */
export async function getFollowCounts(
  profileId: string,
): Promise<{ followers: number; following: number }> {
  const id = encodeURIComponent(profileId);
  const [followers, following] = await Promise.all([
    rest<{ follower_id: string }[]>(`follows?followee_id=eq.${id}&select=follower_id`),
    rest<{ followee_id: string }[]>(`follows?follower_id=eq.${id}&select=followee_id`),
  ]);
  return { followers: followers.length, following: following.length };
}

type RawFollowEdge = { follower?: RawListItem | null; followee?: RawListItem | null };

function edgesToItems(rows: RawFollowEdge[], key: "follower" | "followee"): ProfileListItem[] {
  const out: ProfileListItem[] = [];
  for (const row of rows) {
    const p = row[key];
    if (p) out.push(toListItem(p));
  }
  return out;
}

/** Profiles that follow `profileId`. */
export async function listFollowers(profileId: string): Promise<ProfileListItem[]> {
  const rows = await rest<RawFollowEdge[]>(
    `follows?followee_id=eq.${encodeURIComponent(profileId)}` +
      `&select=follower:profiles!follows_follower_id_fkey(${LIST_FIELDS})` +
      `&order=created_at.desc`,
  );
  return edgesToItems(rows, "follower");
}

/** Profiles that `profileId` follows. */
export async function listFollowing(profileId: string): Promise<ProfileListItem[]> {
  const rows = await rest<RawFollowEdge[]>(
    `follows?follower_id=eq.${encodeURIComponent(profileId)}` +
      `&select=followee:profiles!follows_followee_id_fkey(${LIST_FIELDS})` +
      `&order=created_at.desc`,
  );
  return edgesToItems(rows, "followee");
}

/** Whether the signed-in user already follows `followeeId`. False when signed out. */
export async function amIFollowing(followeeId: string): Promise<boolean> {
  const me = await myAccountId();
  if (!me) return false;
  const rows = await rest<{ follower_id: string }[]>(
    `follows?follower_id=eq.${encodeURIComponent(me)}` +
      `&followee_id=eq.${encodeURIComponent(followeeId)}&select=follower_id&limit=1`,
  );
  return rows.length > 0;
}

function followError(error: unknown): unknown {
  if (error instanceof SocialError) {
    if (error.code === "23514") return new SocialError("Нельзя подписаться на себя", "23514");
    if (
      error.code === "28000" ||
      error.code === "42501" ||
      error.code === "PGRST301" ||
      /permission denied|jwt|unauthorized|row-level security/i.test(error.message)
    ) {
      return new SocialError("Нужен вход в аккаунт", "28000");
    }
  }
  return error;
}

/** Subscribes the signed-in user to `followeeId`. Needs a real account (RLS). */
export async function followUser(followeeId: string): Promise<void> {
  const me = await myAccountId();
  if (!me) throw new SocialError("Нужен вход в аккаунт", "28000");
  try {
    await rest("follows", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ follower_id: me, followee_id: followeeId }),
    });
  } catch (error) {
    if (error instanceof SocialError && error.code === "23505") return; // already following
    throw followError(error);
  }
}

/** Removes the signed-in user's subscription to `followeeId`. */
export async function unfollowUser(followeeId: string): Promise<void> {
  const me = await myAccountId();
  if (!me) throw new SocialError("Нужен вход в аккаунт", "28000");
  await rest(
    `follows?follower_id=eq.${encodeURIComponent(me)}&followee_id=eq.${encodeURIComponent(followeeId)}`,
    { method: "DELETE", headers: { Prefer: "return=minimal" } },
  );
}

// ---------- shared (public) playlists ----------

/** A track snapshot stored inside a shared playlist. Everything needed to
 *  re-resolve the stream on another install, minus the (session-bound) src. */
export type SharedTrack = {
  id: string;
  title: string;
  artist: string;
  duration: number;
  albumTitle?: string;
  thumb?: string;
  ytId?: string;
  vkId?: string;
  ya?: { albumId?: string; trackId: string };
  spotifyId?: string;
  soundcloudId?: string;
};

export type SharedPlaylistInput = {
  title: string;
  tracks: SharedTrack[];
};

/** A row of the `shares` table as returned to a profile visitor. */
export type SharedPlaylistRow = {
  id: string;
  payload: { title?: string; tracks?: SharedTrack[] } | null;
};

/** Public playlists a profile has opened up. Readable by anyone (RLS). */
export async function listSharedPlaylists(ownerId: string): Promise<SharedPlaylistRow[]> {
  return rest<SharedPlaylistRow[]>(
    `shares?owner_id=eq.${encodeURIComponent(ownerId)}` +
      `&kind=eq.playlist&order=created_at.desc&select=id,payload`,
  );
}

/**
 * Replaces the signed-in user's public playlists with `playlists`: the whole
 * set of playlist shares is deleted and the given ones are inserted again.
 * Needs a real account. An empty list simply hides everything.
 */
export async function publishSharedPlaylists(playlists: SharedPlaylistInput[]): Promise<void> {
  const me = await myAccountId();
  if (!me) throw new SocialError("Нужен вход в аккаунт", "28000");
  await rest(`shares?owner_id=eq.${encodeURIComponent(me)}&kind=eq.playlist`, {
    method: "DELETE",
    headers: { Prefer: "return=minimal" },
  });
  if (!playlists.length) return;
  const rows = playlists.map((p) => ({ owner_id: me, kind: "playlist", payload: p }));
  await rest("shares", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(rows),
  });
}
