# Supabase

Magnetic keeps its social layer in Supabase (project ref `yaujummgribzyfdbvqch`).

**Auth model:** accounts are **email + password only**. There are no anonymous
accounts — the app never creates one, and `06_no_anonymous.sql` makes that a
rule of the database. The client only ever talks to Supabase with the
publishable (anon) key; `service_role` is never shipped.

## Order to run

Paste these into the Supabase SQL editor (or apply via the Supabase MCP / CLI),
in this order. Every file is idempotent, so re-running is safe.

| # | File | What it adds |
|---|------|--------------|
| — | `schema.sql` | Tables (`profiles`, `profile_stats`, `profile_views`, `follows`, `activity`, `shares`), RLS policies, and the view-counting RPCs. |
| 02 | `02_usernames.sql` | `reserved_usernames`, case-insensitive uniqueness, and the `claim_username()` RPC. |
| 03 | `03_bio.sql` | The `profiles.bio` column. |
| 04 | `04_username_status.sql` | The `username_status()` RPC — says *why* a name is `invalid` / `reserved` / `taken` / `ok`. |
| 05 | `05_profile_preview.sql` | `profile_preview_by_email()` — powers the sign-in "welcome back" header (avatar, name, `@handle`, crown). Runs as `security definer` because email lives in `auth.users`. |
| 06 | `06_no_anonymous.sql` | A `BEFORE INSERT` trigger on `auth.users` that rejects anonymous rows, so no anonymous account can be created even if the project toggle is left on. |

## `profile_preview_by_email` — a note on privacy

The function lets an anonymous caller turn an email into a public profile. That
is an **account-enumeration vector**. It only exposes fields the profile makes
public anyway (`username`, `display_name`, `avatar_url`, `hue`), but if that is
not acceptable, gate it behind a session or drop it and remove the lookup from
`src/lib/api.ts`.
