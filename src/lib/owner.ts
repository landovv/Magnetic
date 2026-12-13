/**
 * The app owner(s).
 *
 * The crown is a purely cosmetic "владелец" badge — it decides nothing about
 * access, it only draws a little crown next to a name. Keep the list short;
 * usernames are unique in the database, so only the owner can hold these.
 */
export const OWNER_USERNAMES = ["landovv"];

/** True when the given username belongs to an owner. */
export function isOwner(username?: string | null): boolean {
  const name = (username ?? "").trim().toLowerCase();
  return name.length > 0 && OWNER_USERNAMES.includes(name);
}
