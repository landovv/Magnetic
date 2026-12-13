import type { User } from "@supabase/supabase-js";
import { peekSession, supabase } from "./supabase";

/**
 * Real accounts: Supabase Auth email + password.
 *
 * New installs create a normal account with signUp. Existing installs that
 * still carry an anonymous session are converted in place with updateUser,
 * so their user id and claimed username survive. When the project requires
 * email confirmation, the caller gets a `verify` outcome and finishes the
 * flow after the user clicks the link in their inbox.
 */

export type AuthReason =
  | "email_taken"
  | "invalid_credentials"
  | "email_unconfirmed"
  | "weak_password"
  | "invalid_email"
  | "rate_limit"
  | "network"
  | "not_configured"
  | "no_password"
  | "unknown";

const RU: Record<AuthReason, string> = {
  email_taken: "Аккаунт с этой почтой уже есть — войдите.",
  invalid_credentials: "Неверная почта или пароль.",
  email_unconfirmed: "Сначала подтвердите почту.",
  weak_password: "Пароль слишком короткий.",
  invalid_email: "Проверьте адрес почты.",
  rate_limit: "Слишком много попыток. Подождите минуту и попробуйте снова.",
  network: "Нет связи с сервером. Проверьте интернет и попробуйте снова.",
  not_configured: "Аккаунты не настроены в этой сборке.",
  no_password: "У аккаунта ещё нет пароля.",
  unknown: "Не удалось выполнить вход. Попробуйте ещё раз.",
};

export class AuthError extends Error {
  reason: AuthReason;
  raw: string;

  constructor(reason: AuthReason, raw = "") {
    super(RU[reason]);
    this.name = "AuthError";
    this.reason = reason;
    this.raw = raw;
  }
}

function mapAuthError(error: { message?: string; status?: number } | null): AuthError {
  const raw = error?.message ?? "";
  const text = raw.toLowerCase();
  if (/already registered|already been registered|already exists|already in use|email exists/.test(text)) {
    return new AuthError("email_taken", raw);
  }
  if (/invalid login credentials/.test(text)) {
    return new AuthError("invalid_credentials", raw);
  }
  if (/email not confirmed|email not verified/.test(text)) {
    return new AuthError("email_unconfirmed", raw);
  }
  if (/password should be at least|password.*too short|weak password/.test(text)) {
    return new AuthError("weak_password", raw);
  }
  if (/invalid email|validate email|email address is invalid/.test(text)) {
    return new AuthError("invalid_email", raw);
  }
  if (/rate limit|too many requests|only request this after|security purposes/.test(text)) {
    return new AuthError("rate_limit", raw);
  }
  if (/failed to fetch|network|load failed|fetch failed/.test(text) || error?.status === 0) {
    return new AuthError("network", raw);
  }
  return new AuthError("unknown", raw);
}

function confirmed(user: User | null, email: string): boolean {
  const wanted = email.trim().toLowerCase();
  return Boolean(
    user &&
      user.email?.toLowerCase() === wanted &&
      user.email_confirmed_at &&
      !user.new_email,
  );
}

export type RegistrationOutcome =
  | { kind: "ready"; user: User }
  | { kind: "verify"; flow: "link" | "signup"; email: string };

/**
 * Reserves the email for a real account. With an anonymous session this links
 * the email to the same user id; otherwise it creates a fresh account. When
 * confirmations are on, the email is not active yet and `verify` is returned.
 */
export async function beginRegistration(
  email: string,
  password: string,
  displayName: string,
): Promise<RegistrationOutcome> {
  if (!supabase) throw new AuthError("not_configured");
  const normalized = email.trim().toLowerCase();
  const session = await peekSession().catch(() => null);
  const user = session?.user;

  if (user?.is_anonymous) {
    const { data, error } = await supabase.auth.updateUser({ email: normalized });
    if (error) throw mapAuthError(error);
    if (confirmed(data.user, normalized)) {
      const { error: passwordError } = await supabase.auth.updateUser({ password });
      if (passwordError) throw mapAuthError(passwordError);
      return { kind: "ready", user: data.user };
    }
    return { kind: "verify", flow: "link", email: normalized };
  }

  if (user) {
    // Already signed in on this device; onboarding only needs a profile row.
    return { kind: "ready", user };
  }

  const { data, error } = await supabase.auth.signUp({
    email: normalized,
    password,
    options: { data: { display_name: displayName } },
  });
  if (error) throw mapAuthError(error);
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    // Supabase deliberately hides "already registered" when confirmations are
    // on; an empty identities array is the documented tell.
    throw new AuthError("email_taken");
  }
  if (data.session?.user) return { kind: "ready", user: data.session.user };
  return { kind: "verify", flow: "signup", email: normalized };
}

/** True once the email change link has been used and the session sees it. */
export async function emailLinkConfirmed(email: string): Promise<boolean> {
  if (!supabase) throw new AuthError("not_configured");
  const { data, error } = await supabase.auth.getUser();
  if (error) throw mapAuthError(error);
  return confirmed(data.user, email);
}

/** Adds the password after the linked email is verified. */
export async function finishLinkedAccount(password: string): Promise<void> {
  if (!supabase) throw new AuthError("not_configured");
  if (!password) throw new AuthError("no_password");
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw mapAuthError(error);
}

/** Sends the confirmation mail again for whichever flow created the account. */
export async function resendConfirmation(
  flow: "link" | "signup",
  email: string,
): Promise<void> {
  if (!supabase) throw new AuthError("not_configured");
  const normalized = email.trim().toLowerCase();
  // Both flows have a dedicated resend: reusing updateUser would start
  // another email change instead of repeating the pending one.
  const { error } = await supabase.auth.resend({
    type: flow === "signup" ? "signup" : "email_change",
    email: normalized,
  });
  if (error) throw mapAuthError(error);
}

export async function signIn(email: string, password: string): Promise<User> {
  if (!supabase) throw new AuthError("not_configured");
  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password,
  });
  if (error) throw mapAuthError(error);
  if (!data.user) throw new AuthError("unknown");
  return data.user;
}

export async function signOut(): Promise<void> {
  if (!supabase) return;
  // Desktop sign-out should not revoke sessions on the listener's other
  // devices or the web player.
  const { error } = await supabase.auth.signOut({ scope: "local" });
  if (error) throw mapAuthError(error);
}

export function authMessage(error: unknown): string {
  if (error instanceof AuthError) return error.message;
  if (error instanceof Error && error.message) {
    if (/failed to fetch|network|load failed/i.test(error.message)) return RU.network;
    return error.message;
  }
  return RU.unknown;
}
