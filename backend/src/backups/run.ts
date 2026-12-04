// The daily backup of every Durable Object and the KV keys that are not made
// again (#1197, docs/backups.md, factory standards/operations.md §3).
// Modelled on Starlings services/control-plane/src/backups.ts.
//
// The hourly cron calls `runBackup`. From 03:00 UTC on, each tick backs up the
// objects of the day that are not in the bucket yet, at most MAX_PER_RUN, and
// records each in `backups/<day>/progress.json`. When every object is in, the
// tick writes the KV dumps and then `manifest.json`: a day is complete only
// when its manifest exists. The backup bucket (`septena-backups`, not the
// production bucket) expires objects after 30 days.
//
// Each object writes its own backup (`backupTo`), so the Worker moves no rows.
// A shared project is backed up before the member's TaskStore that names it:
// a member is done only when its projects are, so a later tick that finds the
// member done never misses a project.
//
// Every file except progress.json and manifest.json (ids, counts and
// checksums only) is encrypted to BACKUP_PUBLIC_KEY (crypto.ts, format sbk1).
// A complete day is then copied to the off-site bucket in a second account
// when its credentials are set (remote.ts).

import type { Env } from "../env.js";
import { logEvent } from "../util.js";
import type { BackupResult, RestoreResult } from "./snapshot.js";
import { encryptBackup, readBackupText, sha256Hex, type Bytes } from "./crypto.js";
import { putRemote, remoteConfig } from "./remote.js";
import { GLOBAL_ACCOUNT_STORE_NAME } from "../store/AccountStore.js";
import { SUPPORT_STORE_NAME } from "../support/store.js";
import { identityShardNames } from "../store/IdentityStore.js";

/// The UTC hour before which the daily backup does not start.
export const BACKUP_HOUR_UTC = 3;
/// No complete run in this long counts the `backup` failure kind.
export const BACKUP_STALE_MS = 36 * 60 * 60 * 1000;
/// Objects one tick backs up at most; the next tick goes on.
export const MAX_PER_RUN = 300;
const PARALLEL = 8;
const KV_GET_BATCH = 100;

export type BackupStore = "TaskStore" | "ProjectStore" | "AccountStore" | "SupportStore" | "IdentityStore";
export const BACKUP_STORES: readonly BackupStore[] = ["TaskStore", "ProjectStore", "AccountStore", "SupportStore", "IdentityStore"];

const FOLDER: Record<BackupStore, string> = {
  TaskStore: "tasks",
  ProjectStore: "projects",
  AccountStore: "accounts",
  SupportStore: "support",
  /// The 64 identity shards (ADR 0074, #1170): `shard-00` … `shard-63`.
  IdentityStore: "identities",
};

/// The one-object stores and the names they live under.
const GLOBAL_ID: Partial<Record<BackupStore, string>> = { AccountStore: GLOBAL_ACCOUNT_STORE_NAME, SupportStore: SUPPORT_STORE_NAME };

/// KV namespaces in the backup, and the key prefixes of each. Sessions, OAuth
/// tokens and every key in STATE are made again by a sign-in or expire within
/// hours, so they are left out (docs/backups.md, "made again").
export const KV_BACKUP: ReadonlyArray<{ binding: "TOKENS" | "CLIENTS"; prefixes: readonly string[] | null }> = [
  { binding: "TOKENS", prefixes: ["trial-used:", "ent-aat:", "ical:"] },
  { binding: "CLIENTS", prefixes: null },
];

const ID_RE = /^[A-Za-z0-9:_.-]{1,128}$/u;

export function backupKey(day: string, store: BackupStore, id: string): string {
  return `backups/${day}/${FOLDER[store]}/${id}.json`;
}
export const progressKey = (day: string) => `backups/${day}/progress.json`;
export const manifestKey = (day: string) => `backups/${day}/manifest.json`;
export const kvKey = (day: string, binding: string) => `backups/${day}/kv/${binding}.json`;
/// Written when the day is in the off-site bucket.
export const remoteKey = (day: string) => `backups/${day}/remote.json`;

/// What a store object answers for a backup or a restore (snapshot.ts).
export interface BackupObject {
  backupTo(key: string): Promise<BackupResult>;
  restoreFrom(key: string, throwaway: boolean, secretKey?: string): Promise<RestoreResult>;
  discardRestoreTest(): Promise<boolean>;
}

export function backupObject(env: Env, store: BackupStore, name: string): BackupObject | null {
  const ns = { TaskStore: env.TASK_STORE, ProjectStore: env.PROJECT_STORE, AccountStore: env.ACCOUNT_STORE, SupportStore: env.SUPPORT_STORE, IdentityStore: env.IDENTITY_STORE }[store];
  if (!ns) return null;
  return ns.get(ns.idFromName(name)) as unknown as BackupObject;
}

export interface ObjectEntry extends BackupResult {
  store: BackupStore;
  id: string;
}

/// The attachment bytes copied into the day's folder. A day with more than
/// MAX_ATTACHMENTS objects copies the first ones and counts the `backup` kind.
export const MAX_ATTACHMENTS = 2000;

export interface AttachmentsEntry {
  prefix: string;
  objects: number;
  bytes: number;
  truncated: boolean;
}

export interface KvEntry {
  key: string;
  namespace: string;
  keys: number;
  bytes: number;
  sha256: string;
}

export interface Progress {
  day: string;
  startedAt: number;
  objects: Record<string, ObjectEntry>;
}

export interface Manifest {
  version: 1;
  /// "sbk1": every file but progress.json and manifest.json is encrypted.
  /// Absent on the first, plain day (2026-12-03).
  encryption?: "sbk1";
  day: string;
  startedAt: number;
  completedAt: number;
  /// Objects and rows per store, keys per KV namespace.
  stores: Record<string, { objects?: number; rows?: number; keys?: number }>;
  objects: ObjectEntry[];
  kv: KvEntry[];
  attachments: AttachmentsEntry | null;
}

export interface BackupReport {
  day: string | null;
  /// The off-site copy: done this call, skipped (no credentials), failed.
  remote?: "copied" | "skipped" | "failed";
  /// Objects this call backed up.
  saved: number;
  /// Objects that failed this call; the next tick tries them again.
  failed: number;
  /// Objects of the day still to back up after this call.
  remaining: number;
  /// The day's manifest exists.
  done: boolean;
}

async function readJson<T>(bucket: R2Bucket, key: string): Promise<T | null> {
  const object = await bucket.get(key);
  return object ? JSON.parse(await object.text()) as T : null;
}

/// Plain JSON: progress.json, manifest.json and remote.json only.
async function putJson(bucket: R2Bucket, key: string, value: unknown): Promise<{ bytes: number; sha256: string }> {
  const body = JSON.stringify(value);
  const sha256 = await sha256Hex(body);
  await bucket.put(key, body, { httpMetadata: { contentType: "application/json" }, sha256 });
  return { bytes: body.length, sha256 };
}

/// Encrypted JSON (crypto.ts). `sha256` is over the stored bytes.
async function putSealed(bucket: R2Bucket, key: string, value: unknown, publicKey: string): Promise<{ bytes: number; sha256: string }> {
  const body = await encryptBackup(publicKey, new TextEncoder().encode(JSON.stringify(value)));
  const sha256 = await sha256Hex(body);
  await bucket.put(key, body, { httpMetadata: { contentType: "application/octet-stream" }, sha256 });
  return { bytes: body.length, sha256 };
}

export function backupFailure(reason: string, fields: Record<string, unknown> = {}): void {
  logEvent("failure", { kind: "backup", reason, ...fields });
}

/// Every account the backup covers: the account index and the identity table.
async function userIds(env: Env): Promise<string[]> {
  const accounts = backupObject(env, "AccountStore", GLOBAL_ACCOUNT_STORE_NAME) as unknown as { backupUserIds(): Promise<string[]> } | null;
  if (!accounts) return [];
  return (await accounts.backupUserIds()).filter((id) => ID_RE.test(id));
}

async function dumpKv(env: Env, day: string, binding: "TOKENS" | "CLIENTS", prefixes: readonly string[] | null): Promise<KvEntry> {
  const ns = env[binding];
  const entries: Array<{ name: string; value: string; expiration?: number; metadata?: unknown }> = [];
  for (const prefix of prefixes ?? [undefined]) {
    let cursor: string | undefined;
    do {
      const page = await ns.list({ prefix, cursor });
      for (let i = 0; i < page.keys.length; i += KV_GET_BATCH) {
        const batch = page.keys.slice(i, i + KV_GET_BATCH);
        const values = await ns.get(batch.map((k) => k.name), "text");
        for (const k of batch) {
          const value = values.get(k.name);
          if (value === null || value === undefined) continue;
          entries.push({
            name: k.name,
            value,
            ...(k.expiration ? { expiration: k.expiration } : {}),
            ...(k.metadata !== undefined ? { metadata: k.metadata } : {}),
          });
        }
      }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
  }
  const key = kvKey(day, binding);
  const written = await putSealed(env.BACKUPS!, key, { namespace: binding, exportedAt: Date.now(), entries }, env.BACKUP_PUBLIC_KEY!);
  return { key, namespace: binding, keys: entries.length, ...written };
}

/// Copy every attachment object into `backups/<day>/attachments/`, encrypted.
/// The original content type moves to the `content-type` custom metadata.
async function copyAttachments(env: Env, day: string): Promise<AttachmentsEntry> {
  const prefix = `backups/${day}/attachments/`;
  let objects = 0;
  let bytes = 0;
  let truncated = false;
  let cursor: string | undefined;
  do {
    const page = await env.ATTACHMENTS.list({ cursor });
    for (const item of page.objects) {
      if (objects >= MAX_ATTACHMENTS) {
        truncated = true;
        break;
      }
      const object = await env.ATTACHMENTS.get(item.key);
      if (!object) continue;
      const sealed = await encryptBackup(env.BACKUP_PUBLIC_KEY!, new Uint8Array(await object.arrayBuffer()));
      await env.BACKUPS!.put(prefix + item.key, sealed, {
        httpMetadata: { contentType: "application/octet-stream" },
        customMetadata: { ...object.customMetadata, "content-type": object.httpMetadata?.contentType ?? "" },
      });
      objects += 1;
      bytes += item.size;
    }
    cursor = page.truncated && !truncated ? page.cursor : undefined;
  } while (cursor);
  if (truncated) backupFailure("attachments_truncated", { day, copied: objects });
  return { prefix, objects, bytes, truncated };
}

export function buildManifest(day: string, progress: Progress, kv: KvEntry[], now: number, attachments: AttachmentsEntry | null = null): Manifest {
  const objects = Object.values(progress.objects).sort((a, b) => a.key.localeCompare(b.key));
  const stores: Manifest["stores"] = {};
  for (const store of BACKUP_STORES) {
    const own = objects.filter((o) => o.store === store);
    stores[store] = { objects: own.length, rows: own.reduce((sum, o) => sum + o.rows, 0) };
  }
  for (const entry of kv) stores[`KV ${entry.namespace}`] = { keys: entry.keys };
  if (attachments) stores["R2 septena-attachments"] = { objects: attachments.objects };
  return { version: 1, encryption: "sbk1", day, startedAt: progress.startedAt, completedAt: now, stores, objects, kv, attachments };
}

/**
 * Copy a complete day to the off-site bucket: every file of the day, then
 * manifest.json last, then the remote.json marker in this bucket. Without the
 * three BACKUP_REMOTE_* secrets it logs the `backup_remote_skipped` kind.
 */
export async function copyRemote(env: Env, day: string, now = Date.now()): Promise<"copied" | "skipped" | "failed"> {
  const bucket = env.BACKUPS!;
  let cfg;
  try {
    cfg = remoteConfig(env);
  } catch (error) {
    backupFailure("remote_config_invalid", { day, error: String(error) });
    return "failed";
  }
  if (!cfg) {
    logEvent("failure", { kind: "backup_remote_skipped", day, reason: "BACKUP_REMOTE_* not set" });
    return "skipped";
  }
  try {
    const keys: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await bucket.list({ prefix: `backups/${day}/`, cursor });
      keys.push(...page.objects.map((o) => o.key));
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    const files = keys.filter((k) => k !== manifestKey(day) && k !== remoteKey(day));
    let bytes = 0;
    for (const key of [...files, manifestKey(day)]) {
      const object = await bucket.get(key);
      if (!object) continue;
      const body = new Uint8Array(await object.arrayBuffer()) as Bytes;
      await putRemote(cfg, key, body);
      bytes += body.length;
    }
    await putJson(bucket, remoteKey(day), { day, bucket: cfg.bucket, files: files.length + 1, bytes, copiedAt: now });
    logEvent("backup_remote_done", { day, files: files.length + 1, bytes });
    return "copied";
  } catch (error) {
    backupFailure("remote_copy_failed", { day, error: String(error) });
    return "failed";
  }
}

/**
 * One tick of the daily backup. `force` runs before 03:00 UTC too (the admin
 * route). `fresh` starts the day again and overwrites its files (the admin
 * route, after a format change). Never throws for one object: a failed object
 * is logged, counted and tried again on the next tick.
 */
export async function runBackup(env: Env, now = Date.now(), opts: { force?: boolean; fresh?: boolean } = {}): Promise<BackupReport> {
  const report: BackupReport = { day: null, saved: 0, failed: 0, remaining: 0, done: false };
  const bucket = env.BACKUPS;
  if (!bucket) return report;
  const at = new Date(now);
  if (!opts.force && at.getUTCHours() < BACKUP_HOUR_UTC) return report;
  const day = at.toISOString().slice(0, 10);
  report.day = day;
  if (!env.BACKUP_PUBLIC_KEY) {
    // Fail closed: never write a plain backup.
    backupFailure("no_public_key", { day });
    return report;
  }

  if (opts.fresh) {
    await bucket.delete([manifestKey(day), progressKey(day), remoteKey(day)]);
  } else if (await bucket.head(manifestKey(day))) {
    report.done = true;
    // A day whose off-site copy failed (or whose credentials came later) is
    // copied on the next tick.
    if (remoteConfig(env) && !(await bucket.head(remoteKey(day)))) report.remote = await copyRemote(env, day, now);
    return report;
  }

  const progress = (!opts.fresh && await readJson<Progress>(bucket, progressKey(day))) || { day, startedAt: now, objects: {} };
  const has = (store: BackupStore, id: string) => backupKey(day, store, id) in progress.objects;

  const save = async (store: BackupStore, id: string): Promise<boolean> => {
    if (has(store, id)) return true;
    const object = backupObject(env, store, GLOBAL_ID[store] ?? id);
    if (!object) return true;
    try {
      const result = await object.backupTo(backupKey(day, store, id));
      progress.objects[result.key] = { ...result, store, id };
      report.saved += 1;
      return true;
    } catch (error) {
      report.failed += 1;
      logEvent("backup_object_failed", { day, store, id, error: String(error) });
      return false;
    }
  };

  const work: Array<() => Promise<unknown>> = [];
  for (const store of ["AccountStore", "SupportStore"] as const) {
    if (!has(store, "global")) work.push(() => save(store, "global"));
  }
  if (env.IDENTITY_STORE) {
    for (const shard of identityShardNames()) {
      if (!has("IdentityStore", shard)) work.push(() => save("IdentityStore", shard));
    }
  }
  const pendingUsers = (await userIds(env)).filter((id) => !has("TaskStore", id));
  for (const userId of pendingUsers) {
    work.push(async () => {
      const task = backupObject(env, "TaskStore", userId) as unknown as (BackupObject & { backupShareIds(): Promise<string[]> }) | null;
      if (!task) return;
      let projectsOk = true;
      try {
        for (const shareId of (await task.backupShareIds()).filter((id) => ID_RE.test(id))) {
          if (!(await save("ProjectStore", shareId))) projectsOk = false;
        }
      } catch (error) {
        projectsOk = false;
        report.failed += 1;
        logEvent("backup_object_failed", { day, store: "TaskStore", id: userId, error: String(error) });
      }
      if (projectsOk) await save("TaskStore", userId);
    });
  }

  const thisRun = work.slice(0, MAX_PER_RUN);
  for (let i = 0; i < thisRun.length; i += PARALLEL) {
    await Promise.all(thisRun.slice(i, i + PARALLEL).map((fn) => fn()));
  }
  await putJson(bucket, progressKey(day), progress);
  report.remaining = work.length - thisRun.length + report.failed;

  if (report.failed > 0) backupFailure("objects_failed", { day, failed: report.failed });
  if (report.remaining > 0) {
    logEvent("backup_progress", { day, saved: report.saved, failed: report.failed, remaining: report.remaining });
    return report;
  }

  try {
    const kv: KvEntry[] = [];
    for (const { binding, prefixes } of KV_BACKUP) kv.push(await dumpKv(env, day, binding, prefixes));
    const attachments = env.ATTACHMENTS ? await copyAttachments(env, day) : null;
    const manifest = buildManifest(day, progress, kv, now, attachments);
    await putJson(bucket, manifestKey(day), manifest);
    report.done = true;
    logEvent("backup_done", { day, stores: manifest.stores });
  } catch (error) {
    backupFailure("kv_or_manifest_failed", { day, error: String(error) });
    return report;
  }
  report.remote = await copyRemote(env, day, now);
  return report;
}

/// The newest complete day (today or yesterday is enough for the age check).
export async function latestManifest(env: Env, now = Date.now()): Promise<Manifest | null> {
  const bucket = env.BACKUPS;
  if (!bucket) return null;
  for (let back = 0; back <= 1; back += 1) {
    const day = new Date(now - back * 86_400_000).toISOString().slice(0, 10);
    const manifest = await readJson<Manifest>(bucket, manifestKey(day));
    if (manifest) return manifest;
  }
  return null;
}

/// Counts the `backup` failure kind when no run completed in 36 hours.
export async function checkBackupAge(env: Env, now = Date.now()): Promise<boolean> {
  if (!env.BACKUPS) {
    backupFailure("bucket_not_bound");
    return false;
  }
  const latest = await latestManifest(env, now);
  if (latest && now - latest.completedAt <= BACKUP_STALE_MS) return true;
  backupFailure("no_complete_run_36h", { last: latest?.day ?? null });
  return false;
}

/// The cron entry: one tick, then the age check. Never throws.
export async function backupTick(env: Env, now = Date.now()): Promise<void> {
  try {
    await runBackup(env, now);
  } catch (error) {
    backupFailure("run_failed", { error: String(error) });
  }
  try {
    await checkBackupAge(env, now);
  } catch (error) {
    backupFailure("age_check_failed", { error: String(error) });
  }
}

// ---- restore ----

export interface RestoreCheck {
  store: BackupStore;
  id: string;
  ok: boolean;
  expectedRows: number;
  restoredRows: number;
  problems: string[];
}

/// A throwaway object of the same class: a fresh random name nobody uses.
function throwawayName(): string {
  return `restore-test:${crypto.randomUUID()}`;
}

/**
 * Restore one object of one day. `throwaway` restores into a fresh object of
 * the same class, compares it with the manifest's counts and wipes it again;
 * production data is not touched. The live path overwrites the object named
 * `id` (the admin route asks for a confirmation first).
 */
export async function restoreOne(
  env: Env,
  day: string,
  store: BackupStore,
  id: string,
  target: "throwaway" | "live",
  expected?: ObjectEntry,
  secretKey?: string,
): Promise<RestoreCheck> {
  const key = backupKey(day, store, id);
  const name = target === "throwaway" ? throwawayName() : (GLOBAL_ID[store] ?? id);
  const object = backupObject(env, store, name);
  if (!object) throw new Error(`The ${store} binding is missing.`);
  const problems: string[] = [];
  let restored: RestoreResult;
  try {
    restored = await object.restoreFrom(key, target === "throwaway", secretKey);
  } finally {
    if (target === "throwaway") await object.discardRestoreTest().catch(() => false);
  }
  problems.push(...restored.mismatches);
  if (expected) {
    if (restored.rows !== expected.rows) problems.push(`rows ${expected.rows} -> ${restored.rows}`);
    for (const [table, n] of Object.entries(expected.tables)) {
      if ((restored.tables[table] ?? 0) !== n) problems.push(`${table} ${n} -> ${restored.tables[table] ?? 0}`);
    }
  }
  return { store, id, ok: problems.length === 0, expectedRows: expected?.rows ?? restored.rows, restoredRows: restored.rows, problems };
}

export interface RestoreTestReport {
  day: string;
  ok: boolean;
  objects: number;
  checked: RestoreCheck[];
  kv: Array<{ namespace: string; ok: boolean; keys: number; problem?: string }>;
  attachments: { ok: boolean; expected: number; found: number } | null;
}

/// The stored file starts with the sbk1 magic.
async function storedEncrypted(bucket: R2Bucket, key: string): Promise<boolean> {
  const head = await bucket.get(key, { range: { offset: 0, length: 4 } });
  if (!head) return false;
  const bytes = new Uint8Array(await head.arrayBuffer());
  return dec4(bytes) === "SBK1";
}
const dec4 = (bytes: Uint8Array) => new TextDecoder().decode(bytes.subarray(0, 4));

/**
 * The restore test (operations standard §3): restore the objects of the
 * newest manifest (or `day`) into throwaway objects and compare counts and
 * rows; check each KV dump's checksum and key count. `limit` caps the
 * TaskStores and ProjectStores it restores; the global objects and the
 * identity shards that hold rows always go.
 * A failure counts the `restore_test` kind. `secretKey` decrypts the files
 * for this call only; it is never stored or logged.
 */
export async function runRestoreTest(
  env: Env,
  opts: { day?: string; limit?: number; secretKey?: string } = {},
  now = Date.now(),
): Promise<RestoreTestReport | null> {
  const bucket = env.BACKUPS;
  if (!bucket) return null;
  const manifest = opts.day
    ? await readJson<Manifest>(bucket, manifestKey(opts.day))
    : await latestManifest(env, now);
  if (!manifest) return null;
  const limit = opts.limit ?? 25;
  const globals = manifest.objects.filter((o) => GLOBAL_ID[o.store]);
  // Every identity shard that holds rows goes too: the shards sort before the
  // TaskStores and would otherwise use up `limit`.
  const shards = manifest.objects.filter((o) => o.store === "IdentityStore" && o.rows > 0);
  const others = manifest.objects.filter((o) => !GLOBAL_ID[o.store] && o.store !== "IdentityStore").slice(0, limit);
  const checked: RestoreCheck[] = [];
  for (const entry of [...globals, ...shards, ...others]) {
    try {
      const check = await restoreOne(env, manifest.day, entry.store, entry.id, "throwaway", entry, opts.secretKey);
      // An encrypted day must hold no plain file. A Durable Object that still
      // ran the code before encryption wrote one on 2026-12-03.
      if (manifest.encryption === "sbk1" && !(await storedEncrypted(bucket, entry.key))) {
        check.ok = false;
        check.problems.push("stored in plain text");
      }
      checked.push(check);
    } catch (error) {
      checked.push({ store: entry.store, id: entry.id, ok: false, expectedRows: entry.rows, restoredRows: 0, problems: [String(error)] });
    }
  }
  const kv: RestoreTestReport["kv"] = [];
  for (const entry of manifest.kv) {
    const object = await bucket.get(entry.key);
    if (!object) {
      kv.push({ namespace: entry.namespace, ok: false, keys: 0, problem: "missing" });
      continue;
    }
    const body = new Uint8Array(await object.arrayBuffer()) as Bytes;
    if ((await sha256Hex(body)) !== entry.sha256) {
      kv.push({ namespace: entry.namespace, ok: false, keys: 0, problem: "checksum differs" });
      continue;
    }
    try {
      const keys = (JSON.parse(await readBackupText(body, opts.secretKey)) as { entries: unknown[] }).entries.length;
      const problem = keys !== entry.keys ? `keys ${entry.keys} -> ${keys}` : undefined;
      kv.push({ namespace: entry.namespace, ok: !problem, keys, ...(problem ? { problem } : {}) });
    } catch (error) {
      kv.push({ namespace: entry.namespace, ok: false, keys: 0, problem: String(error) });
    }
  }
  let attachments: RestoreTestReport["attachments"] = null;
  if (manifest.attachments) {
    let found = 0;
    let cursor: string | undefined;
    do {
      const page = await bucket.list({ prefix: manifest.attachments.prefix, cursor });
      found += page.objects.length;
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    attachments = { ok: found === manifest.attachments.objects, expected: manifest.attachments.objects, found };
  }
  const ok = checked.every((c) => c.ok) && kv.every((k) => k.ok) && (attachments?.ok ?? true);
  if (!ok) logEvent("failure", { kind: "restore_test", day: manifest.day });
  logEvent("restore_test", { day: manifest.day, ok, objects: checked.length });
  return { day: manifest.day, ok, objects: manifest.objects.length, checked, kv, attachments };
}
