import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";

const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/+$/, "") ?? "";
const key = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ?? "";

/** Shared Supabase client, or null when the project is not configured. */
export const supabase: SupabaseClient | null =
  url && key
    ? createClient(url, key, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          // Desktop app: there is no OAuth redirect URL to parse.
          detectSessionInUrl: false,
        },
      })
    : null;

/**
 * Reads the saved session without creating one. Public reads and username
 * checks work with the publishable key; only claiming a profile needs a real
 * signed-in account, which registration creates.
 */
export async function peekSession(): Promise<Session | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session ?? null;
}

