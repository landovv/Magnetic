-- Profile bio / status line.
--
-- Safe to re-run (idempotent). Run after supabase/schema.sql and
-- supabase/02_usernames.sql.
--
-- A single short line shown under the username in the personal cabinet.
-- Kept tiny on purpose so the free tier stays comfortable.

alter table public.profiles
  add column if not exists bio text not null default '';

alter table public.profiles drop constraint if exists bio_length;
alter table public.profiles
  add constraint bio_length check (char_length(bio) <= 160);
