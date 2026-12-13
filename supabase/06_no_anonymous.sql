-- 06 — email-only accounts: no anonymous sign-ups.
--
-- Magnetic registers accounts with email + password. This guard makes that a
-- rule of the database, not just of the client: any attempt to create an
-- anonymous `auth.users` row is rejected, even if the project's
-- "anonymous sign-ins" toggle is left on.
--
-- It is a BEFORE INSERT trigger, so it never touches the "link email onto an
-- existing account" path (that is an UPDATE) and never affects normal email
-- sign-ups (`is_anonymous = false`).
--
-- Safe to re-run. Run after schema.sql.
--
-- To undo: drop trigger block_anonymous_signups on auth.users;
--          drop function public.block_anonymous_signups();

create or replace function public.block_anonymous_signups()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.is_anonymous then
    raise exception using
      errcode = '42501',
      message = 'Anonymous sign-ins are disabled — register with email and password.';
  end if;
  return new;
end;
$$;

drop trigger if exists block_anonymous_signups on auth.users;
create trigger block_anonymous_signups
  before insert on auth.users
  for each row
  execute function public.block_anonymous_signups();
