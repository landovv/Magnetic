/** One-shot intent for the next time the onboarding gate is shown. */
export type AuthIntent = "signup" | "signin" | "link";

let pending: AuthIntent | null = null;

export function setAuthIntent(intent: AuthIntent) {
  pending = intent;
}

/** Reads without consuming, safe for a state initializer that may run twice. */
export function peekAuthIntent(): AuthIntent | null {
  return pending;
}

/** Clears the intent once the screen has mounted. */
export function takeAuthIntent(): AuthIntent | null {
  const intent = pending;
  pending = null;
  return intent;
}
