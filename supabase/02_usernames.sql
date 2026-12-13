-- Usernames: one per account, case-insensitive, format-checked, with a
-- reserved-name list and an atomic "claim" path.
--
-- Safe to re-run (idempotent). Run after supabase/schema.sql.
--
-- Guarantees:
--   * uniqueness is enforced by the database, not the client, so two devices
--     racing for the same name cannot both win;
--   * case-insensitive ("Landovv" == "landovv") because names are stored
--     lower-case and a functional unique index backs it up;
--   * only a-z, 0-9 and _ , 3..24 chars;
--   * a reserved list (admin, support, magnetic, ...) nobody can take.

-- ---------- normalise + format ----------

-- Lower-case any legacy values first so the constraint can be added.
update public.profiles
   set username = lower(trim(username))
 where username <> lower(trim(username));

alter table public.profiles drop constraint if exists username_length;
alter table public.profiles drop constraint if exists username_format;
alter table public.profiles
  add constraint username_format
  check (username ~ '^[a-z0-9_]{3,24}$');

-- Defensive: case-insensitive uniqueness even if the lower-case rule changes.
create unique index if not exists profiles_username_lower_idx
  on public.profiles (lower(username));

-- ---------- reserved names ----------

create table if not exists public.reserved_usernames (
  username text primary key
);

insert into public.reserved_usernames (username) values
  ('admin'), ('administrator'), ('root'), ('support'), ('help'), ('moderator'),
  ('staff'), ('official'), ('magnetic'), ('volna'), ('me'), ('you'), ('self'),
  ('api'), ('www'), ('app'), ('null'), ('undefined')
on conflict (username) do nothing;

alter table public.reserved_usernames enable row level security;
drop policy if exists "reserved are public" on public.reserved_usernames;
create policy "reserved are public"
  on public.reserved_usernames for select using (true);

grant select on public.reserved_usernames to anon, authenticated;

-- ---------- helpers ----------

-- True when the name is well-formed, not reserved and free.
create or replace function public.username_available(p_username text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select lower(trim(p_username)) ~ '^[a-z0-9_]{3,24}$'
     and not exists (
       select 1 from public.reserved_usernames
        where username = lower(trim(p_username))
     )
     and not exists (
       select 1 from public.profiles
        where lower(username) = lower(trim(p_username))
     );
$$;

grant execute on function public.username_available(text) to anon, authenticated;

-- Atomically claims a username for the signed-in user, creating the profile
-- row and its stats row on first call. Raises a clear error when the name is
-- taken, reserved or malformed. Uniqueness is decided by the database.
create or replace function public.claim_username(p_username text)
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_name text := lower(trim(p_username));
  v_row  public.profiles;
begin
  if v_uid is null then
    raise exception 'auth required' using errcode = '28000';
  end if;
  if v_name !~ '^[a-z0-9_]{3,24}$' then
    raise exception 'invalid username' using errcode = '22023';
  end if;
  if exists (select 1 from public.reserved_usernames where username = v_name) then
    raise exception 'username reserved' using errcode = 'P0001';
  end if;

  insert into public.profiles (id, username)
  values (v_uid, v_name)
  on conflict (id) do update set username = excluded.username
  returning * into v_row;

  insert into public.profile_stats (profile_id)
  values (v_uid)
  on conflict (profile_id) do nothing;

  return v_row;
exception
  when unique_violation then
    -- Someone else already holds the name.
    raise exception 'username taken' using errcode = '23505';
end;
$$;

grant execute on function public.claim_username(text) to authenticated;
