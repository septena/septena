// A Durable Object's SQLite tables as JSON, and back (#1197, docs/backups.md).
// Every store class (TaskStore, ProjectStore, AccountStore, SupportStore)
// calls these from its own `backupTo`, `restoreFrom` and `discardRestoreTest`
// methods, so the object writes its own backup to R2 and the Worker moves no
// rows. Modelled on Starlings services/control-plane/src/object-snapshot.ts.
//
// The table list comes from `sqlite_master`, not from a hand list, so a table
// a later migration adds is backed up without a change here. Cloudflare's own
// tables (`_cf_*`) and SQLite's (`sqlite_*`) are left out.

import { z } from "zod";
import { encryptBackup, readBackupText, sha256Hex } from "./crypto.js";

export const SNAPSHOT_VERSION = 1;

/// A SQLite value as JSON: a BLOB goes as base64 under `$base64`.
export type SnapshotValue = string | number | null | { $base64: string };

export interface ObjectSnapshot {
  version: typeof SNAPSHOT_VERSION;
  exported_at: number;
  tables: Record<string, Array<Record<string, SnapshotValue>>>;
}

/// What an import accepts. A snapshot comes from R2, so it is read, not trusted.
export const objectSnapshotSchema = z.object({
  version: z.literal(SNAPSHOT_VERSION),
  exported_at: z.number(),
  tables: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
});

/// What `backupTo` reports. The run writes it into the day's manifest.
export interface BackupResult {
  key: string;
  rows: number;
  tables: Record<string, number>;
  bytes: number;
  sha256: string;
}

/// What `restoreFrom` reports: rows per table after the import, and the
/// tables whose rows are not the snapshot's (empty when the copy is exact).
export interface RestoreResult {
  key: string;
  rows: number;
  tables: Record<string, number>;
  mismatches: string[];
}

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/u;

/// The marker table of a throwaway restore target. It starts with `_`, so it
/// is bookkeeping: an import never writes or empties it.
const RESTORE_TEST_TABLE = "_restore_test";

function ownTables(sql: SqlStorage): string[] {
  return sql.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .toArray()
    .map((row) => row.name)
    .filter((name) => IDENTIFIER.test(name) && !name.startsWith("sqlite_") && !name.startsWith("_cf_"));
}

/// Bookkeeping tables (`_restore_test`) are exported but never imported.
function isBookkeeping(table: string): boolean {
  return table.startsWith("_");
}

function encodeValue(value: unknown): SnapshotValue {
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
    const bytes = value instanceof ArrayBuffer
      ? new Uint8Array(value)
      : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return { $base64: btoa(binary) };
  }
  if (value === null || typeof value === "string" || typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  throw new Error("A SQLite value has a type a snapshot cannot hold.");
}

function decodeValue(value: unknown): SqlStorageValue {
  if (value && typeof value === "object" && typeof (value as { $base64?: unknown }).$base64 === "string") {
    const binary = atob((value as { $base64: string }).$base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
  }
  if (value === null || typeof value === "string" || typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  throw new Error("A snapshot value is not a SQLite value.");
}

/// Every row of every table this object owns.
export function exportSqlState(sql: SqlStorage, now = Date.now()): ObjectSnapshot {
  const tables: ObjectSnapshot["tables"] = {};
  for (const table of ownTables(sql)) {
    tables[table] = sql.exec<Record<string, SqlStorageValue>>(`SELECT * FROM "${table}"`).toArray()
      .map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, encodeValue(value)])));
  }
  return { version: SNAPSHOT_VERSION, exported_at: now, tables };
}

/// Rows per table, bookkeeping tables left out.
export function tableCounts(snapshot: ObjectSnapshot): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [table, rows] of Object.entries(snapshot.tables)) {
    if (!isBookkeeping(table)) out[table] = rows.length;
  }
  return out;
}

export function snapshotRows(snapshot: ObjectSnapshot): number {
  return Object.values(tableCounts(snapshot)).reduce((sum, n) => sum + n, 0);
}

/**
 * Replace this object's tables with the snapshot's rows, in one transaction.
 * Fails closed before it writes anything: a snapshot that is not version 1,
 * or that names a table this object does not have (a project's snapshot sent
 * to a TaskStore), is refused. A table the snapshot does not name is emptied.
 * A column the snapshot has and the table no longer has is left out; a column
 * the table has and the snapshot does not takes its default.
 */
export function importSqlState(storage: DurableObjectStorage, input: unknown): Record<string, number> {
  const snapshot = objectSnapshotSchema.parse(input);
  const sql = storage.sql;
  const tables = ownTables(sql).filter((table) => !isBookkeeping(table));
  const unknown = Object.keys(snapshot.tables).filter((table) => !isBookkeeping(table) && !tables.includes(table));
  if (unknown.length > 0) throw new Error(`The snapshot has tables this object does not: ${unknown.join(", ")}.`);
  const columns = new Map(tables.map((table) => [
    table,
    new Set(sql.exec<{ name: string }>(`PRAGMA table_info("${table}")`).toArray().map((column) => column.name)),
  ]));
  const counts: Record<string, number> = {};
  storage.transactionSync(() => {
    for (const table of tables) sql.exec(`DELETE FROM "${table}"`);
    for (const table of tables) {
      const known = columns.get(table)!;
      const rows = snapshot.tables[table] ?? [];
      for (const row of rows) {
        const keys = Object.keys(row).filter((key) => known.has(key));
        if (keys.length === 0) continue;
        sql.exec(
          `INSERT INTO "${table}" (${keys.map((key) => `"${key}"`).join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`,
          ...keys.map((key) => decodeValue(row[key])),
        );
      }
      counts[table] = rows.length;
    }
  });
  return counts;
}

/// SHA-256 of a table's rows on `columns`, row and column order ignored.
async function tableDigest(rows: ReadonlyArray<Record<string, unknown>>, columns: ReadonlySet<string>): Promise<string> {
  const lines = rows.map((row) => JSON.stringify([...columns].sort().map((column) => [column, row[column] ?? null]))).sort();
  return sha256Hex(lines.join("\n"));
}

/// Every table where `target`'s rows are not `source`'s, compared on the
/// columns both sides have. Bookkeeping tables are left out.
export async function compareSnapshots(source: ObjectSnapshot, target: ObjectSnapshot): Promise<string[]> {
  const out: string[] = [];
  const tables = new Set([...Object.keys(source.tables), ...Object.keys(target.tables)]);
  for (const table of [...tables].sort()) {
    if (isBookkeeping(table)) continue;
    const from = source.tables[table] ?? [];
    const to = target.tables[table] ?? [];
    if (from.length !== to.length) {
      out.push(`${table} (${from.length} -> ${to.length} rows)`);
      continue;
    }
    if (from.length === 0) continue;
    const targetColumns = new Set(Object.keys(to[0]!));
    const columns = new Set(Object.keys(from[0]!).filter((column) => targetColumns.has(column)));
    if (await tableDigest(from, columns) !== await tableDigest(to, columns)) out.push(`${table} (rows differ)`);
  }
  return out;
}

// ---- the three store methods, shared by every store class ----

/// Export this object, encrypt it to `publicKey` (crypto.ts) and write it to
/// `key` in the backup bucket. Fails closed: no public key, no backup.
/// `sha256` is the checksum of the stored (encrypted) bytes.
export async function writeBackup(
  storage: DurableObjectStorage,
  bucket: R2Bucket | undefined,
  key: string,
  publicKey: string | undefined,
): Promise<BackupResult> {
  if (!bucket) throw new Error("The backup bucket is not configured.");
  if (!publicKey) throw new Error("BACKUP_PUBLIC_KEY is not set: the backup is not written in plain text.");
  const snapshot = exportSqlState(storage.sql);
  const body = await encryptBackup(publicKey, new TextEncoder().encode(JSON.stringify(snapshot)));
  const sha256 = await sha256Hex(body);
  await bucket.put(key, body, { httpMetadata: { contentType: "application/octet-stream" }, sha256 });
  return { key, rows: snapshotRows(snapshot), tables: tableCounts(snapshot), bytes: body.length, sha256 };
}

/**
 * Read `key` from the backup bucket and write it into this object, then
 * export again and compare. `throwaway` marks the object as a restore test
 * target first, so `discardRestoreTest` may wipe it; the live path never
 * sets the marker. `secretKey` decrypts an sbk1 file; it is used for this
 * call only and never stored.
 */
export async function restoreBackup(
  storage: DurableObjectStorage,
  bucket: R2Bucket | undefined,
  key: string,
  throwaway: boolean,
  secretKey: string | undefined,
): Promise<RestoreResult> {
  if (!bucket) throw new Error("The backup bucket is not configured.");
  const object = await bucket.get(key);
  if (!object) throw new Error(`No backup at ${key}.`);
  const text = await readBackupText(new Uint8Array(await object.arrayBuffer()), secretKey);
  const source = objectSnapshotSchema.parse(JSON.parse(text)) as ObjectSnapshot;
  if (throwaway) {
    storage.sql.exec(`CREATE TABLE IF NOT EXISTS ${RESTORE_TEST_TABLE} (at INTEGER NOT NULL)`);
    storage.sql.exec(`INSERT INTO ${RESTORE_TEST_TABLE} (at) VALUES (?)`, Date.now());
  }
  importSqlState(storage, source);
  const after = exportSqlState(storage.sql);
  return { key, rows: snapshotRows(after), tables: tableCounts(after), mismatches: await compareSnapshots(source, after) };
}

/// Wipe a throwaway restore target. Refuses an object without the marker, so
/// it can never wipe a live store.
export async function discardRestoreTest(storage: DurableObjectStorage): Promise<boolean> {
  const marked = storage.sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", RESTORE_TEST_TABLE)
    .toArray().length > 0;
  if (!marked) return false;
  await storage.deleteAlarm();
  await storage.deleteAll();
  return true;
}
