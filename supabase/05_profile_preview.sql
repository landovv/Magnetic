-- Profile preview by email.
--
-- Powers the sign-in "welcome back" header: type an email, see the avatar,
-- display name and @handle (plus the cosmetic crown) behind that account
-- before entering a password.
--
-- Email lives in auth.users, which the client cannot read, so this runs as a
-- security-definer function and returns only the public profile fields.
--
-- ⚠️ Anonymous callers can map an email to an account with this. That is an
-- account-enumeration vector. If that matters, gate it (e.g. require a
-- confirmed session) or drop the function and the lookup client-side.
--
-- Safe to re-run. Run after schema.sql.

create or replace function public.profile_preview_by_email(p_email text)
returns table (
  username     text,
  display_name text,
  avatar_url   text,
  hue          int
)
language sql
stable
security definer
set search_path = public, auth
as $$
  select p.username, p.display_name, p.avatar_url, p.hue
  from auth.users u
  join public.profiles p on p.id = u.id
  where lower(u.email) = lower(trim(p_email))
  limit 1;
$$;

revoke all on function public.profile_preview_by_email(text) from public;
grant execute on function public.profile_preview_by_email(text) to anon, authenticated;
