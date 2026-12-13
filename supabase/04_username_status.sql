-- Username status: why a name can or cannot be used.
--
-- `username_available()` only answers yes/no. The profile editor wants the
-- reason ("reserved" vs "taken" vs malformed) so it can explain why Save is
-- blocked. Safe to re-run (idempotent). Run after 02_usernames.sql.

create or replace function public.username_status(p_username text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when lower(trim(p_username)) !~ '^[a-z0-9_]{3,24}$' then 'invalid'
    when exists (
      select 1 from public.reserved_usernames
       where username = lower(trim(p_username))
    ) then 'reserved'
    when exists (
      select 1 from public.profiles
       where lower(username) = lower(trim(p_username))
    ) then 'taken'
    else 'ok'
  end;
$$;

grant execute on function public.username_status(text) to anon, authenticated;
