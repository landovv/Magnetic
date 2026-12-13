-- Magnetic social layer — Supabase (free tier) schema.
-- Paste into the Supabase SQL Editor, or save as a migration
-- (supabase/migrations/<timestamp>_init.sql) if you use the Supabase CLI.
--
-- Safe to re-run: every statement is idempotent (IF NOT EXISTS / DROP POLICY
-- IF EXISTS), so a partial or repeated run will not fail.
--
-- Design goals:
--   * profiles are public to read, writable only by their owner (RLS);
--   * profile views are deduped per viewer per day and counted through an
--     RPC, so the raw event table stays tiny and the free tier lasts;
--   * every table is ready for the "more features later" plan
--     (follows, activity feed, shared items).

create extension if not exists pgcrypto;   -- gen_random_uuid()

-- ---------- tables ----------

create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  username     text not null unique,
  display_name text not null default '',
  avatar_url   text,
  hue          int  not null default 210,
  created_at   timestamptz not null default now(),
  constraint username_length check (char_length(username) between 3 and 24)
);

-- Counters live apart from the profile row so RLS can make them
-- read-only for clients and writable only by the view RPC.
create table if not exists public.profile_stats (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  views      bigint not null default 0
);

-- One row per viewer per day. `viewer_key` is a client-side install id,
-- never a raw user id, so nothing personal is stored.
create table if not exists public.profile_views (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  viewer_key text not null,
  day        date not null default current_date,
  created_at timestamptz not null default now(),
  primary key (profile_id, viewer_key, day)
);

create table if not exists public.follows (
  follower_id uuid not null references public.profiles (id) on delete cascade,
  followee_id uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (follower_id, followee_id),
  constraint no_self_follow check (follower_id <> followee_id)
);

create table if not exists public.activity (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  kind       text not null,                       -- e.g. 'follow', 'share', 'liked'
  payload    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.shares (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references public.profiles (id) on delete cascade,
  kind       text not null,                       -- 'playlist' | 'track'
  payload    jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists activity_user_idx on public.activity (user_id, created_at desc);
create index if not exists activity_feed_idx on public.activity (created_at desc);
create index if not exists follows_followee_idx on public.follows (followee_id);
create index if not exists profile_views_day_idx on public.profile_views (day);

-- ---------- row level security ----------

alter table public.profiles      enable row level security;
alter table public.profile_stats enable row level security;
alter table public.profile_views enable row level security;
alter table public.follows       enable row level security;
alter table public.activity       enable row level security;
alter table public.shares        enable row level security;

-- profiles: readable by everyone, writable only by the owner.
drop policy if exists "profiles are public" on public.profiles;
create policy "profiles are public"
  on public.profiles for select using (true);

drop policy if exists "insert own profile" on public.profiles;
create policy "insert own profile"
  on public.profiles for insert to authenticated
  with check ((select auth.uid()) = id);

drop policy if exists "update own profile" on public.profiles;
create policy "update own profile"
  on public.profiles for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- stats: public to read, no direct writes (only the RPC below writes).
drop policy if exists "stats are public" on public.profile_stats;
create policy "stats are public"
  on public.profile_stats for select using (true);

-- views: clients cannot touch this table directly at all.
-- (RLS enabled with no policy = deny; the RPC is security definer.)

-- follows: readable, writable by the follower.
drop policy if exists "follows are public" on public.follows;
create policy "follows are public"
  on public.follows for select using (true);

drop policy if exists "follow as self" on public.follows;
create policy "follow as self"
  on public.follows for insert to authenticated
  with check ((select auth.uid()) = follower_id);

drop policy if exists "unfollow as self" on public.follows;
create policy "unfollow as self"
  on public.follows for delete to authenticated
  using ((select auth.uid()) = follower_id);

-- activity: readable by everyone, insertable by the author.
drop policy if exists "activity is public" on public.activity;
create policy "activity is public"
  on public.activity for select using (true);

drop policy if exists "activity as self" on public.activity;
create policy "activity as self"
  on public.activity for insert to authenticated
  with check ((select auth.uid()) = user_id);

-- shares: readable by everyone, owned by the author.
drop policy if exists "shares are public" on public.shares;
create policy "shares are public"
  on public.shares for select using (true);

drop policy if exists "share as self" on public.shares;
create policy "share as self"
  on public.shares for insert to authenticated
  with check ((select auth.uid()) = owner_id);

drop policy if exists "unshare own" on public.shares;
create policy "unshare own"
  on public.shares for delete to authenticated
  using ((select auth.uid()) = owner_id);

-- ---------- view counter ----------

-- Registers a view, deduped per (profile, viewer, day). Returns the fresh
-- total. security definer so an anonymous install can count a view without
-- any account and without direct table access.
create or replace function public.register_profile_view(
  p_username   text,
  p_viewer_key text
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile uuid;
  v_views   bigint;
begin
  if p_viewer_key is null or char_length(p_viewer_key) < 8 then
    raise exception 'invalid viewer key';
  end if;

  select id into v_profile from public.profiles where username = p_username;
  if v_profile is null then
    raise exception 'profile not found';
  end if;

  insert into public.profile_stats (profile_id)
  values (v_profile)
  on conflict (profile_id) do nothing;

  insert into public.profile_views (profile_id, viewer_key, day)
  values (v_profile, p_viewer_key, current_date)
  on conflict (profile_id, viewer_key, day) do nothing;

  -- FOUND is true only when the insert actually added a row.
  if found then
    update public.profile_stats
       set views = views + 1
     where profile_id = v_profile
    returning views into v_views;
  else
    select views into v_views from public.profile_stats where profile_id = v_profile;
  end if;

  return coalesce(v_views, 0);
end;
$$;

grant execute on function public.register_profile_view(text, text) to anon, authenticated;

-- Optional: prune the dedupe table and roll old rows. Enable pg_cron and
-- schedule this if the project grows past the free tier's comfort zone.
create or replace function public.prune_profile_views()
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.profile_views where day < current_date - 2;
$$;

-- ---------- privileges ----------

grant usage on schema public to anon, authenticated;
grant select on public.profiles, public.profile_stats, public.follows,
                public.activity, public.shares to anon, authenticated;
grant insert, update on public.profiles to authenticated;
grant insert, delete on public.follows, public.shares to authenticated;
grant insert on public.activity to authenticated;

-- ---------- realtime (later: live feed / presence) ----------

do $$
begin
  alter publication supabase_realtime add table public.activity;
exception
  when duplicate_object then null;
end $$;
