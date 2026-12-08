export function randomId(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return base64url(buf);
}

export function base64url(buf: Uint8Array): string {
  return btoa(String.fromCharCode(...buf))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export function fromBase64Url(part: string): Uint8Array<ArrayBuffer> {
  const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export async function sha256Base64Url(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return base64url(new Uint8Array(digest));
}

// Structured single-line log. One JSON object per event so `wrangler tail`
// (and any log drain) can be grep'd/filtered by `evt`. Kept deliberately
// terse — never log token values, only their shape/age.
//
// Sampling (ADR 0074 S6): routine info events log at LOG_INFO_SAMPLE_RATE
// (0 to 1, default 1 = all). Problem events always log: see `isAlwaysLogged`.
// Cloudflare head sampling drops whole invocations and cannot keep errors,
// so the sampler lives here and `head_sampling_rate` stays 1.
let infoSampleRate = 1;

/// Reads LOG_INFO_SAMPLE_RATE from the env. A missing or bad value means 1.
export function parseSampleRate(raw: unknown): number {
  if (raw === undefined || raw === null || raw === "") return 1;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : 1;
}

/// Sets the info sample rate for this isolate. Called at each entry point.
export function configureLogSampling(env: { LOG_INFO_SAMPLE_RATE?: string }): void {
  infoSampleRate = parseSampleRate(env.LOG_INFO_SAMPLE_RATE);
}

/// True for an event that must never be dropped: an error or warning level,
/// the sweep event, a refusal or conflict event, a failure (`ok: false` or an `error` field)
/// or a 5xx status.
export function isAlwaysLogged(evt: string, fields: Record<string, unknown> = {}): boolean {
  if (fields.level === "error" || fields.level === "warn") return true;
  if (evt === "account_sweep") return true; // the sweep lag alert needs every run
  if (evt.endsWith("_would_block") || evt.endsWith("_blocked") || evt.endsWith("_conflict")) return true;
  if (fields.ok === false || fields.error !== undefined || fields.logError !== undefined) return true;
  const status = fields.status;
  return typeof status === "number" && status >= 500;
}

/// The sampling decision. `rand` is injectable for tests.
export function shouldLogEvent(
  evt: string,
  fields: Record<string, unknown> = {},
  rate = infoSampleRate,
  rand: () => number = Math.random,
): boolean {
  if (isAlwaysLogged(evt, fields)) return true;
  if (rate >= 1) return true;
  if (rate <= 0) return false;
  return rand() < rate;
}

/** The header that carries a request's id on every answer (docs/SUPPORT_SPEC.md §12). */
export const REQUEST_ID_HEADER = "X-Request-Id";
/** A request id: `req_` and 16 random characters. A support message carries it. */
export const REQUEST_ID_PATTERN = /^req_[A-Za-z0-9_-]{8,40}$/;
export function newRequestId(): string {
  return `req_${randomId(12)}`;
}

export function logEvent(evt: string, fields: Record<string, unknown> = {}): void {
  try {
    if (!shouldLogEvent(evt, fields)) return;
    console.log(JSON.stringify({ evt, ...fields }));
  } catch {
    console.log(JSON.stringify({ evt, logError: "unserializable fields" }));
  }
}

export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get("Cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

/// Escapes text for an HTML body or attribute value.
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
