// The site placement that sent a new account (ADR 0076 decision 7, #1234).
// septena.app appends `ref=<page>:<placement>` to every web app create link.
// The app reads it once on load, keeps it in this tab's sessionStorage
// through sign-in (a provider redirect leaves the page and comes back), and
// sends it with the account-create calls (email code, provider sign-in). The
// backend keeps it only when the call creates the account. No cookie, no
// visit data.

export const SIGNUP_REF_KEY = "septena-signup-ref";
/** The same rule as the backend's `zSignupRef` (backend/src/store/funnel.ts). */
export const SIGNUP_REF_RE = /^[a-z0-9:_/-]{1,64}$/;

type RefStorage = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): RefStorage | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** The ref when it is well formed, else null (dropped). */
export function validSignupRef(raw: string | null | undefined): string | null {
  return typeof raw === "string" && SIGNUP_REF_RE.test(raw) ? raw : null;
}

/**
 * Reads `ref` from `search`, keeps a valid one, and returns the search
 * string without it. A link without a ref keeps the one stored before.
 */
export function captureSignupRef(search: string, storage: RefStorage | null = defaultStorage()): string {
  const params = new URLSearchParams(search);
  if (!params.has("ref")) return search;
  const ref = validSignupRef(params.get("ref"));
  try {
    if (ref) storage?.setItem(SIGNUP_REF_KEY, ref);
  } catch {
    // Storage blocked: the account is counted as direct.
  }
  params.delete("ref");
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}

/** The kept ref, or null. */
export function signupRef(storage: RefStorage | null = defaultStorage()): string | null {
  try {
    return validSignupRef(storage?.getItem(SIGNUP_REF_KEY));
  } catch {
    return null;
  }
}

/** Takes `ref` off the address bar of this page load and keeps it. */
export function captureSignupRefFromLocation(): void {
  if (typeof window === "undefined") return;
  const { pathname, search, hash } = window.location;
  const next = captureSignupRef(search);
  if (next !== search) window.history.replaceState(window.history.state, "", `${pathname}${next}${hash}`);
}
