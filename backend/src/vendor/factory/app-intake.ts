// The Starlings app channel: how an app's backend forwards a support message
// to its Starlings workspace inbox, and how Starlings sends a member's reply
// back. See standards/feedback.md §4 and §6. Starlings serves
// `POST /api/support/app-intake`; each app backend serves its reply URL.
//
// Both directions carry `x-starlings-timestamp` (Unix ms) and
// `x-starlings-signature`, the hex HMAC-SHA256 of
// `<direction>.<timestamp>.<rawBody>`. The key is the shared 64-hex
// `APP_INTAKE_KEY` decoded to its 32 bytes, not the hex text.
//
// Runtime: Web Crypto only. It runs on Workers and on Node 20+. No imports.
// Vendored into app repos by tools/sync.mjs. Do not edit a vendored copy.

export const APP_INTAKE_PATH = '/api/support/app-intake';
export const APP_INTAKE_TIMESTAMP_HEADER = 'x-starlings-timestamp';
export const APP_INTAKE_SIGNATURE_HEADER = 'x-starlings-signature';
/** A signature older or newer than this is refused, on both sides. */
export const APP_INTAKE_WINDOW_MS = 5 * 60 * 1000;
export const APP_INTAKE_BODY_MAX_BYTES = 16_384;
export const APP_INTAKE_TEXT_MAX_CHARS = 10_000;
export const APP_INTAKE_PLATFORMS = ['ios', 'ipados', 'macos', 'android', 'web'] as const;
export type AppIntakePlatform = (typeof APP_INTAKE_PLATFORMS)[number];
export const APP_INTAKE_PLATFORM_LABELS: Readonly<Record<AppIntakePlatform, string>> = {
  ios: 'iOS',
  ipados: 'iPadOS',
  macos: 'macOS',
  android: 'Android',
  web: 'Web',
};
/** The first part of the signed string, so a request cannot be replayed the other way. */
export type AppIntakeDirection = 'intake' | 'reply';

export interface AppIntakeReporter {
  ref: string;
  handle?: string;
  name?: string;
  email?: string;
}

export interface AppIntakeReport {
  platform: AppIntakePlatform;
  app_version?: string;
  build?: number;
  labels: string[];
  has_logs: boolean;
  screenshot_count: number;
  /** A staff-only https link back into the app backend. Starlings never fetches it. */
  attachments_url?: string;
}

/** The app backend → Starlings. */
export interface AppIntakeSubmission {
  message_id: string;
  kind: 'message' | 'report';
  reporter: AppIntakeReporter;
  text: string;
  report?: AppIntakeReport;
}

/** Starlings → the app backend. The backend answers 204. */
export interface AppIntakeReply {
  message_id: string;
  reporter_ref: string;
  text: string;
  author: { name: string };
}

export type Checked<T> = { ok: true; value: T } | { ok: false; errors: string[] };

// ---------------------------------------------------------------- signing

/** The 32 bytes a 64-hex key decodes to, or null when it is missing or malformed. */
export function appIntakeKey(hex: string | undefined | null): ArrayBuffer | null {
  const text = (hex ?? '').trim();
  if (!/^[0-9a-f]{64}$/i.test(text)) return null;
  return hexBytes(text).buffer;
}

export function appIntakeSignedString(direction: AppIntakeDirection, timestamp: string, rawBody: string): string {
  return `${direction}.${timestamp}.${rawBody}`;
}

export async function appIntakeSign(key: ArrayBuffer, direction: AppIntakeDirection, timestamp: string, rawBody: string): Promise<string> {
  const mac = await crypto.subtle.sign('HMAC', await hmacKey(key, 'sign'), utf8(appIntakeSignedString(direction, timestamp, rawBody)));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The two headers for one signed request. */
export async function appIntakeHeaders(key: ArrayBuffer, direction: AppIntakeDirection, rawBody: string, now = Date.now()): Promise<Record<string, string>> {
  const timestamp = String(now);
  return {
    'content-type': 'application/json',
    [APP_INTAKE_TIMESTAMP_HEADER]: timestamp,
    [APP_INTAKE_SIGNATURE_HEADER]: await appIntakeSign(key, direction, timestamp, rawBody),
  };
}

/** Checks the timestamp window and the signature, in constant time. */
export async function appIntakeVerify(
  key: ArrayBuffer,
  direction: AppIntakeDirection,
  input: { timestamp: string | null; signature: string | null; rawBody: string; now?: number },
): Promise<boolean> {
  const { timestamp, signature, rawBody } = input;
  if (!timestamp || !signature) return false;
  if (!/^\d{1,16}$/.test(timestamp)) return false;
  if (Math.abs((input.now ?? Date.now()) - Number(timestamp)) > APP_INTAKE_WINDOW_MS) return false;
  if (!/^[0-9a-f]{64}$/i.test(signature)) return false;
  return crypto.subtle.verify('HMAC', await hmacKey(key, 'verify'), hexBytes(signature), utf8(appIntakeSignedString(direction, timestamp, rawBody)));
}

// ---------------------------------------------------------------- validation

/** Validates and normalizes a submission. Unknown keys are refused. */
export function checkAppIntakeSubmission(input: unknown): Checked<AppIntakeSubmission> {
  const errors: string[] = [];
  const body = record(input, '', ['message_id', 'kind', 'reporter', 'text', 'report'], errors);
  if (!body) return { ok: false, errors };
  const message_id = text(body.message_id, 'message_id', { min: 1, max: 255 }, errors);
  const kind = body.kind === 'message' || body.kind === 'report' ? body.kind : (errors.push('kind: message or report'), undefined);
  const text_ = text(body.text, 'text', { min: 1, max: APP_INTAKE_TEXT_MAX_CHARS }, errors);
  const r = record(body.reporter, 'reporter', ['ref', 'handle', 'name', 'email'], errors);
  let reporter: AppIntakeReporter | undefined;
  if (r) {
    const ref = text(r.ref, 'reporter.ref', { min: 1, max: 255 }, errors);
    const handle = optional(r.handle, 'reporter.handle', 64, errors);
    const name = optional(r.name, 'reporter.name', 120, errors);
    let email = optional(r.email, 'reporter.email', 320, errors)?.toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { errors.push('reporter.email: not an address'); email = undefined; }
    if (ref !== undefined) reporter = strip<AppIntakeReporter>({ ref, handle, name, email });
  }
  let report: AppIntakeReport | undefined;
  if (body.report !== undefined && body.report !== null) {
    const p = record(body.report, 'report', ['platform', 'app_version', 'build', 'labels', 'has_logs', 'screenshot_count', 'attachments_url'], errors);
    if (p) {
      const platform = (APP_INTAKE_PLATFORMS as readonly unknown[]).includes(p.platform) ? (p.platform as AppIntakePlatform) : undefined;
      if (!platform) errors.push(`report.platform: one of ${APP_INTAKE_PLATFORMS.join(', ')}`);
      const app_version = optional(p.app_version, 'report.app_version', 40, errors);
      const build = int(p.build, 'report.build', 0, Number.MAX_SAFE_INTEGER, errors);
      const labels: string[] = [];
      if (p.labels !== undefined && p.labels !== null) {
        if (!Array.isArray(p.labels) || p.labels.length > 10) errors.push('report.labels: at most 10 strings');
        else p.labels.forEach((l, i) => { const v = text(l, `report.labels[${i}]`, { min: 1, max: 40 }, errors); if (v) labels.push(v); });
      }
      const has_logs = p.has_logs === undefined || p.has_logs === null ? false : typeof p.has_logs === 'boolean' ? p.has_logs : (errors.push('report.has_logs: boolean'), false);
      const screenshot_count = int(p.screenshot_count, 'report.screenshot_count', 0, 10, errors) ?? 0;
      let attachments_url = optional(p.attachments_url, 'report.attachments_url', 500, errors);
      if (attachments_url && !isHttps(attachments_url)) { errors.push('report.attachments_url: https URL'); attachments_url = undefined; }
      if (platform) report = strip<AppIntakeReport>({ platform, app_version, build, labels, has_logs, screenshot_count, attachments_url });
    }
  }
  if (kind === 'report' && body.report == null) errors.push('report: a report carries report');
  if (kind === 'message' && body.report != null) errors.push('report: only a report carries report');
  if (errors.length || !message_id || !kind || !text_ || !reporter) return { ok: false, errors };
  return { ok: true, value: strip<AppIntakeSubmission>({ message_id, kind, reporter, text: text_, report }) };
}

/** Validates a reply from Starlings. Unknown keys are refused. */
export function checkAppIntakeReply(input: unknown): Checked<AppIntakeReply> {
  const errors: string[] = [];
  const body = record(input, '', ['message_id', 'reporter_ref', 'text', 'author'], errors);
  if (!body) return { ok: false, errors };
  const message_id = text(body.message_id, 'message_id', { min: 1, max: 255, trim: false }, errors);
  const reporter_ref = text(body.reporter_ref, 'reporter_ref', { min: 1, max: 255, trim: false }, errors);
  const text_ = text(body.text, 'text', { min: 1, max: 20_000, trim: false }, errors);
  const a = record(body.author, 'author', ['name'], errors);
  const name = a ? text(a.name, 'author.name', { min: 0, max: 200, trim: false }, errors) : undefined;
  if (errors.length || message_id === undefined || reporter_ref === undefined || text_ === undefined || name === undefined) return { ok: false, errors };
  return { ok: true, value: { message_id, reporter_ref, text: text_, author: { name } } };
}

// ---------------------------------------------------------------- helpers

function utf8(value: string): ArrayBuffer {
  return new TextEncoder().encode(value).buffer as ArrayBuffer;
}

function hexBytes(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

async function hmacKey(raw: ArrayBuffer, usage: 'sign' | 'verify'): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);
}

function record(value: unknown, path: string, keys: string[], errors: string[]): Record<string, unknown> | undefined {
  const label = path || 'body';
  if (typeof value !== 'object' || value === null || Array.isArray(value)) { errors.push(`${label}: object`); return undefined; }
  const extra = Object.keys(value).filter((k) => !keys.includes(k));
  if (extra.length) errors.push(`${label}: unknown keys ${extra.join(', ')}`);
  return value as Record<string, unknown>;
}

function text(value: unknown, path: string, limits: { min: number; max: number; trim?: boolean }, errors: string[]): string | undefined {
  if (typeof value !== 'string') { errors.push(`${path}: string`); return undefined; }
  const v = limits.trim === false ? value : value.trim();
  if (v.length < limits.min || v.length > limits.max) { errors.push(`${path}: ${limits.min} to ${limits.max} characters`); return undefined; }
  return v;
}

/** A missing, null or empty string is undefined. */
function optional(value: unknown, path: string, max: number, errors: string[]): string | undefined {
  if (value === undefined || value === null) return undefined;
  const v = text(value, path, { min: 0, max }, errors);
  return v || undefined;
}

function int(value: unknown, path: string, min: number, max: number, errors: string[]): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) { errors.push(`${path}: integer ${min} to ${max}`); return undefined; }
  return value;
}

function isHttps(value: string): boolean {
  try { return new URL(value).protocol === 'https:'; } catch { return false; }
}

/** Drops undefined keys, so the value fits exactOptionalPropertyTypes. */
function strip<T extends object>(value: { [K in keyof T]: T[K] | undefined }): T {
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value)) if (v !== undefined) out[key] = v;
  return out as T;
}
