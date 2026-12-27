import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createTestAccountStore,
  createTestProjectStore,
  createTestSupportStore,
  createTestTaskStore,
  installWorkerTestHooks,
} from "./taskStoreHarness.ts";

installWorkerTestHooks();

// The daily backup and the restore test (#1197, docs/backups.md).

const {
  runBackup, runRestoreTest, restoreOne, checkBackupAge, backupKey, manifestKey, progressKey, kvKey, remoteKey, BACKUP_STALE_MS,
} = await import("../src/backups/run.ts");
const { importSqlState } = await import("../src/backups/snapshot.ts");
const { encryptBackup, decryptBackup, isEncrypted } = await import("../src/backups/crypto.ts");
const { signingKey, signedPut } = await import("../src/backups/remote.ts");

/// A test key pair in the sbk1 key strings (docs/backups.md, "Encryption").
async function keyPair() {
  const pair = await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return { publicKey: `sbk1-public:${jwk.x}`, secretKey: `sbk1-secret:${jwk.d}:${jwk.x}` };
}
const KEYS = await keyPair();
const enc = new TextEncoder();
const dec = new TextDecoder();

/// An in-memory R2 bucket: the calls the backup makes. Holds bytes.
function memoryBucket(seed: Record<string, string> = {}) {
  const data = new Map<string, Uint8Array>(Object.entries(seed).map(([k, v]) => [k, enc.encode(v)]));
  const meta = new Map<string, { httpMetadata?: unknown; customMetadata?: Record<string, string> }>();
  const object = (key: string) => {
    const bytes = data.get(key)!;
    return {
      key,
      size: bytes.length,
      body: bytes,
      httpMetadata: { contentType: "text/plain" },
      customMetadata: meta.get(key)?.customMetadata ?? {},
      text: async () => dec.decode(bytes),
      arrayBuffer: async () => bytes.slice().buffer,
    };
  };
  return {
    data,
    meta,
    /// A plain JSON file (progress.json, manifest.json).
    json(key: string) { return JSON.parse(dec.decode(data.get(key)!)); },
    /// An encrypted JSON file, opened with the test secret key.
    async sealed(key: string) {
      const bytes = data.get(key)!;
      assert.ok(isEncrypted(bytes as never), `${key} is not encrypted`);
      return JSON.parse(dec.decode(await decryptBackup(KEYS.secretKey, bytes as never)));
    },
    async put(key: string, value: unknown, opts: { customMetadata?: Record<string, string> } = {}) {
      data.set(key, typeof value === "string" ? enc.encode(value) : new Uint8Array(value as Uint8Array));
      meta.set(key, opts);
    },
    async get(key: string) { return data.has(key) ? object(key) : null; },
    async head(key: string) { return data.has(key) ? { key } : null; },
    async delete(keys: string | string[]) { for (const k of [keys].flat()) data.delete(k); },
    async list(opts: { prefix?: string; cursor?: string } = {}) {
      const objects = [...data.keys()].filter((k) => k.startsWith(opts.prefix ?? "")).sort()
        .map((key) => ({ key, size: data.get(key)!.length }));
      return { objects, truncated: false };
    },
  };
}

/// An in-memory KV namespace: list and bulk get.
function memoryKv(entries: Record<string, string>) {
  return {
    async list(opts: { prefix?: string } = {}) {
      const keys = Object.keys(entries).filter((k) => k.startsWith(opts.prefix ?? "")).sort().map((name) => ({ name }));
      return { keys, list_complete: true };
    },
    async get(keys: string[]) {
      return new Map(keys.map((k) => [k, entries[k] ?? null]));
    },
  };
}

/// A Durable Object namespace over harness stores, made on first use.
function namespace<T extends object>(make: (name: string) => Promise<{ store: T; db: unknown }>) {
  const made = new Map<string, Promise<{ store: T; db: unknown }>>();
  const open = (name: string) => {
    if (!made.has(name)) made.set(name, make(name));
    return made.get(name)!;
  };
  return {
    made,
    idFromName: (name: string) => name,
    get: (name: string) => new Proxy({}, {
      get: (_target, method: string) => async (...args: unknown[]) => {
        const { store } = await open(name);
        return (store as Record<string, (...a: unknown[]) => unknown>)[method](...args);
      },
    }),
  };
}

const U1 = "u_backuptestaccountone01";
const U2 = "u_backuptestaccounttwo02";
let seq = 0;
const opId = () => `bk_${++seq}`;

async function harness() {
  const BACKUPS = memoryBucket();
  const env: Record<string, unknown> = {
    BACKUPS,
    BACKUP_PUBLIC_KEY: KEYS.publicKey,
    ATTACHMENTS: memoryBucket({ "u/u1/att/a1": "bytes-1", "u/u2/att/a2": "bytes-22" }),
    TOKENS: memoryKv({
      "trial-used:u1": "1",
      "ent-aat:abc": "u1",
      "v2:access:secret": "{}",
      "api-refresh:secret": "u1",
    }),
    CLIENTS: memoryKv({ "v2:client:c1": "{\"clientId\":\"c1\"}" }),
  };
  const tasks = namespace(async () => createTestTaskStore(undefined, env));
  const projects = namespace(async () => createTestProjectStore(env));
  const accounts = namespace(async () => createTestAccountStore(undefined, env));
  const support = namespace(async () => createTestSupportStore(undefined, env));
  Object.assign(env, { TASK_STORE: tasks, PROJECT_STORE: projects, ACCOUNT_STORE: accounts, SUPPORT_STORE: support });

  // Two accounts with tasks; u1 is a member of shared project sh1.
  const account = accounts.get("global") as unknown as { resolveOrCreateIdentity(p: string, s: string, u?: string): Promise<unknown> };
  for (const [userId, titles] of [[U1, ["One", "Two"]], [U2, ["Three"]]] as const) {
    await account.resolveOrCreateIdentity("email", `${userId}@example.test`, userId);
    const task = tasks.get(userId) as unknown as { push(ops: unknown[], actor: string): unknown };
    await task.push(titles.map((title, i) => ({
      clientOpId: opId(), op: "upsert", entity: "task", id: `${userId}-t${i}`, fields: { title, status: "open" },
    })), "app");
  }
  const u1 = await tasks.made.get(U1)!;
  (u1.db as { exec(sql: string): void }).exec(
    `INSERT INTO shares (id, userId, localProjectId, memberId, role, info, joinedAt) VALUES ('sh1', '${U1}', 'p1', 'm1', 'owner', '{}', 1)`,
  );
  await (projects.get("sh1") as unknown as { migrate(): Promise<void> }).migrate();
  const project = await projects.made.get("sh1")!;
  (project.db as { exec(sql: string): void }).exec(
    "INSERT INTO members (userId, memberId, name, role, joinedAt) VALUES ('u1', 'm1', 'One', 'owner', 1)",
  );
  return { env, BACKUPS, tasks, projects };
}

const DAY = "2026-12-03";
const AFTER_THREE = Date.parse(`${DAY}T04:17:00Z`);

describe("daily backup", () => {
  it("does nothing before 03:00 UTC unless forced", async () => {
    const { env, BACKUPS } = await harness();
    const report = await runBackup(env as never, Date.parse(`${DAY}T02:17:00Z`));
    assert.equal(report.day, null);
    assert.equal(BACKUPS.data.size, 0);
  });

  it("backs up every object, the KV keys kept, the attachments, then writes the manifest", async () => {
    const { env, BACKUPS } = await harness();
    const report = await runBackup(env as never, AFTER_THREE);
    assert.equal(report.failed, 0);
    assert.equal(report.remaining, 0);
    assert.equal(report.done, true);
    for (const key of [
      backupKey(DAY, "TaskStore", U1), backupKey(DAY, "TaskStore", U2), backupKey(DAY, "ProjectStore", "sh1"),
      backupKey(DAY, "AccountStore", "global"), backupKey(DAY, "SupportStore", "global"), progressKey(DAY),
      kvKey(DAY, "TOKENS"), kvKey(DAY, "CLIENTS"), manifestKey(DAY),
      `backups/${DAY}/attachments/u/u1/att/a1`,
    ]) assert.ok(BACKUPS.data.has(key), key);

    const manifest = BACKUPS.json(manifestKey(DAY));
    assert.equal(manifest.encryption, "sbk1");
    assert.equal(manifest.stores.TaskStore.objects, 2);
    assert.ok(manifest.stores.TaskStore.rows >= 3);
    assert.equal(manifest.stores.ProjectStore.objects, 1);
    assert.equal(manifest.stores.AccountStore.objects, 1);
    assert.equal(manifest.stores.SupportStore.objects, 1);
    assert.equal(manifest.stores["R2 septena-attachments"].objects, 2);
    // Sessions and OAuth tokens are made again: only the kept prefixes go.
    assert.equal(manifest.stores["KV TOKENS"].keys, 2);
    assert.equal(manifest.stores["KV CLIENTS"].keys, 1);
    const tokens = await BACKUPS.sealed(kvKey(DAY, "TOKENS"));
    assert.deepEqual(tokens.entries.map((e: { name: string }) => e.name).sort(), ["ent-aat:abc", "trial-used:u1"]);

    const u1 = await BACKUPS.sealed(backupKey(DAY, "TaskStore", U1));
    assert.equal(u1.version, 1);
    assert.equal(u1.tables.tasks.length, 2);
    // Attachment bytes are encrypted too; the content type moves to metadata.
    const att = `backups/${DAY}/attachments/u/u1/att/a1`;
    assert.equal(dec.decode(await decryptBackup(KEYS.secretKey, BACKUPS.data.get(att)! as never)), "bytes-1");
    assert.equal(BACKUPS.meta.get(att)?.customMetadata?.["content-type"], "text/plain");
    assert.ok(!dec.decode(BACKUPS.data.get(backupKey(DAY, "TaskStore", U1))!).includes("One"));

    // A later tick finds the manifest and does nothing.
    const again = await runBackup(env as never, AFTER_THREE + 3_600_000);
    assert.deepEqual([again.done, again.saved], [true, 0]);
  });

  it("goes on from progress.json and skips objects already saved", async () => {
    const { env, BACKUPS } = await harness();
    await runBackup(env as never, AFTER_THREE);
    BACKUPS.data.delete(manifestKey(DAY));
    const progress = BACKUPS.json(progressKey(DAY));
    delete progress.objects[backupKey(DAY, "TaskStore", U2)];
    BACKUPS.data.set(progressKey(DAY), enc.encode(JSON.stringify(progress)));
    const report = await runBackup(env as never, AFTER_THREE + 3_600_000);
    assert.equal(report.saved, 1);
    assert.equal(report.done, true);
  });

  it("counts the backup failure kind when no run completed in 36 hours", async () => {
    const { env } = await harness();
    const logs: string[] = [];
    const log = console.log;
    console.log = (line: string) => logs.push(line);
    try {
      assert.equal(await checkBackupAge(env as never, AFTER_THREE), false);
      await runBackup(env as never, AFTER_THREE);
      assert.equal(await checkBackupAge(env as never, AFTER_THREE + 60_000), true);
      assert.equal(await checkBackupAge(env as never, AFTER_THREE + BACKUP_STALE_MS + 3_600_000), false);
    } finally {
      console.log = log;
    }
    const failures = logs.map((l) => JSON.parse(l)).filter((e) => e.evt === "failure" && e.kind === "backup");
    assert.equal(failures.length, 2);
  });
});

describe("restore", () => {
  it("restores every object into a throwaway object, matches the manifest and wipes it", async () => {
    const { env, tasks } = await harness();
    await runBackup(env as never, AFTER_THREE);
    const report = await runRestoreTest(env as never, { secretKey: KEYS.secretKey }, AFTER_THREE + 60_000);
    assert.ok(report);
    assert.equal(report.day, DAY);
    assert.equal(report.ok, true, JSON.stringify(report.checked.filter((c) => !c.ok)));
    assert.equal(report.checked.length, 5);
    assert.ok(report.kv.every((k) => k.ok));
    assert.deepEqual(report.attachments, { ok: true, expected: 2, found: 2 });
    // The throwaway TaskStores are wiped; the live ones keep their rows.
    for (const [name, made] of tasks.made) {
      const { db } = await made;
      const tables = (db as { prepare(s: string): { all(): unknown[] } })
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all();
      if (name.startsWith("restore-test:")) assert.equal(tables.length, 0, name);
      else assert.ok(tables.length > 0, name);
    }
  });

  it("reports a backup that lost rows", async () => {
    const { env, BACKUPS } = await harness();
    await runBackup(env as never, AFTER_THREE);
    const manifest = BACKUPS.json(manifestKey(DAY));
    const entry = manifest.objects.find((o: { key: string }) => o.key === backupKey(DAY, "TaskStore", U1));
    const snapshot = await BACKUPS.sealed(entry.key);
    snapshot.tables.tasks.pop();
    BACKUPS.data.set(entry.key, await encryptBackup(KEYS.publicKey, enc.encode(JSON.stringify(snapshot))));
    const check = await restoreOne(env as never, DAY, "TaskStore", U1, "throwaway", entry, KEYS.secretKey);
    assert.equal(check.ok, false);
    assert.ok(check.problems.some((p) => p.startsWith("tasks ")), check.problems.join("; "));
    const report = await runRestoreTest(env as never, { day: DAY, secretKey: KEYS.secretKey });
    assert.equal(report!.ok, false);
  });

  it("never wipes a live object", async () => {
    const { tasks } = await harness();
    const live = tasks.get(U1) as unknown as { discardRestoreTest(): Promise<boolean> };
    assert.equal(await live.discardRestoreTest(), false);
    const { db } = await tasks.made.get(U1)!;
    const rows = (db as { prepare(s: string): { all(): Array<{ n: number }> } }).prepare("SELECT COUNT(*) AS n FROM tasks").all();
    assert.equal(rows[0].n, 2);
  });

  it("restores a live object over its current state", async () => {
    const { env, tasks } = await harness();
    await runBackup(env as never, AFTER_THREE);
    const task = tasks.get(U2) as unknown as { push(ops: unknown[], actor: string): unknown };
    await task.push([{ clientOpId: opId(), op: "upsert", entity: "task", id: "late", fields: { title: "After", status: "open" } }], "app");
    const check = await restoreOne(env as never, DAY, "TaskStore", U2, "live", undefined, KEYS.secretKey);
    assert.equal(check.ok, true, check.problems.join("; "));
    const { db } = await tasks.made.get(U2)!;
    const ids = (db as { prepare(s: string): { all(): Array<{ id: string }> } }).prepare("SELECT id FROM tasks ORDER BY id").all();
    assert.deepEqual(ids.map((r) => r.id), [`${U2}-t0`]);
  });

  it("restores a checklist project with its mode, checked row and headings (#828)", async () => {
    const { env, tasks } = await harness();
    const task = tasks.get(U2) as unknown as { push(ops: unknown[], actor: string): unknown };
    await task.push([
      { clientOpId: opId(), op: "upsert", entity: "project", id: "groceries",
        fields: { title: "Groceries", status: "active", checklistMode: "groceries" } },
      { clientOpId: opId(), op: "upsert", entity: "task", id: "dairy",
        fields: { title: "Dairy", project: "groceries", kind: "heading", status: "open", position: 1 } },
      { clientOpId: opId(), op: "upsert", entity: "task", id: "milk",
        fields: { title: "Milk", project: "groceries", heading: "dairy", position: 2, status: "checklistChecked" } },
      { clientOpId: opId(), op: "upsert", entity: "task", id: "eggs",
        fields: { title: "Eggs", project: "groceries", heading: "dairy", position: 3, status: "open" } },
    ], "app");
    await runBackup(env as never, AFTER_THREE);
    // Lose the rows, then restore the live object from the backup.
    const { db } = await tasks.made.get(U2)!;
    (db as { exec(sql: string): void }).exec("DELETE FROM tasks WHERE project = 'groceries'");
    const check = await restoreOne(env as never, DAY, "TaskStore", U2, "live", undefined, KEYS.secretKey);
    assert.equal(check.ok, true, check.problems.join("; "));
    type Q = { prepare(s: string): { all(): Array<Record<string, unknown>> } };
    const [project] = (db as Q).prepare("SELECT checklistMode FROM projects WHERE id = 'groceries'").all();
    assert.equal(project.checklistMode, "groceries");
    const rows = (db as Q).prepare("SELECT id, status, heading, position, scheduled, today FROM tasks WHERE project = 'groceries' AND kind IS NOT 'heading' ORDER BY id").all();
    assert.deepEqual(rows.map((r) => [r.id, r.status, r.heading, r.position]), [
      ["eggs", "open", "dairy", 3], ["milk", "checklistChecked", "dairy", 2],
    ]);
    const [heading] = (db as Q).prepare("SELECT id, kind FROM tasks WHERE id = 'dairy'").all();
    assert.equal(heading.kind, "heading");
  });

  it("refuses a snapshot with a table the object does not have", async () => {
    const { tasks } = await harness();
    await (tasks.get(U1) as unknown as { backupShareIds(): Promise<string[]> }).backupShareIds();
    const { store } = await tasks.made.get(U1)!;
    const storage = (store as unknown as { ctx: { storage: DurableObjectStorage } }).ctx.storage;
    assert.throws(
      () => importSqlState(storage, { version: 1, exported_at: 0, tables: { nope: [] } }),
      /tables this object does not: nope/,
    );
  });
});

/// Collect the JSON log lines `fn` writes.
async function captureLogs(fn: () => Promise<unknown>): Promise<Array<Record<string, unknown>>> {
  const logs: string[] = [];
  const log = console.log;
  console.log = (line: string) => logs.push(line);
  try {
    await fn();
  } finally {
    console.log = log;
  }
  return logs.flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
}

describe("encryption", () => {
  it("round-trips and refuses the wrong key or a changed file", async () => {
    const sealed = await encryptBackup(KEYS.publicKey, enc.encode("hello backup"));
    assert.equal(dec.decode(sealed.subarray(0, 4)), "SBK1");
    assert.equal(dec.decode(await decryptBackup(KEYS.secretKey, sealed)), "hello backup");
    const other = await keyPair();
    await assert.rejects(() => decryptBackup(other.secretKey, sealed), /does not decrypt/);
    const changed = sealed.slice();
    changed[changed.length - 1] ^= 1;
    await assert.rejects(() => decryptBackup(KEYS.secretKey, changed), /does not decrypt/);
    // Two files of the same text differ (fresh ephemeral key and IV).
    const again = await encryptBackup(KEYS.publicKey, enc.encode("hello backup"));
    assert.notDeepEqual([...again.subarray(4, 48)], [...sealed.subarray(4, 48)]);
  });

  it("writes no backup without the public key and counts the backup kind", async () => {
    const { env, BACKUPS } = await harness();
    delete env.BACKUP_PUBLIC_KEY;
    const logs = await captureLogs(() => runBackup(env as never, AFTER_THREE));
    assert.equal(BACKUPS.data.size, 0);
    assert.ok(logs.some((e) => e.evt === "failure" && e.kind === "backup" && e.reason === "no_public_key"));
  });

  it("needs the secret key to restore, and still reads a plain file of the first day", async () => {
    const { env, BACKUPS } = await harness();
    await runBackup(env as never, AFTER_THREE);
    const report = await runRestoreTest(env as never, { day: DAY });
    assert.equal(report!.ok, false);
    assert.ok(report!.checked.every((c) => c.problems.some((p) => /needs the secret key/.test(p))));
    // A plain snapshot (written before encryption) restores with no key.
    const key = backupKey(DAY, "TaskStore", U2);
    BACKUPS.data.set(key, enc.encode(JSON.stringify(await BACKUPS.sealed(key))));
    const check = await restoreOne(env as never, DAY, "TaskStore", U2, "throwaway");
    assert.equal(check.ok, true, check.problems.join("; "));
    // In an encrypted day the restore test fails that plain file.
    const report2 = await runRestoreTest(env as never, { day: DAY, secretKey: KEYS.secretKey });
    assert.equal(report2!.ok, false);
    assert.deepEqual(report2!.checked.filter((c) => !c.ok).map((c) => [c.id, c.problems]), [[U2, ["stored in plain text"]]]);
  });

  it("starts the day again with fresh and overwrites its files", async () => {
    const { env, BACKUPS } = await harness();
    await runBackup(env as never, AFTER_THREE);
    const key = backupKey(DAY, "TaskStore", U1);
    const before = BACKUPS.data.get(key)!;
    const report = await runBackup(env as never, AFTER_THREE + 60_000, { force: true, fresh: true });
    assert.deepEqual([report.done, report.saved], [true, 5]);
    assert.notDeepEqual([...BACKUPS.data.get(key)!.subarray(4, 36)], [...before.subarray(4, 36)]);
  });
});

describe("off-site copy", () => {
  it("logs backup_remote_skipped when the credentials are not set", async () => {
    const { env } = await harness();
    let report: { remote?: string } = {};
    const logs = await captureLogs(async () => { report = await runBackup(env as never, AFTER_THREE); });
    assert.equal(report.remote, "skipped");
    assert.ok(logs.some((e) => e.evt === "failure" && e.kind === "backup_remote_skipped"));
  });

  it("copies every file of the day, manifest last, with a signed PUT", async () => {
    const { env, BACKUPS } = await harness();
    Object.assign(env, {
      BACKUP_REMOTE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
      BACKUP_REMOTE_ACCESS_KEY_ID: "AKTEST",
      BACKUP_REMOTE_SECRET_ACCESS_KEY: "secret-test",
    });
    const puts: Request[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: Request) => { puts.push(input); return new Response("", { status: 200 }); }) as typeof fetch;
    let report: { remote?: string } = {};
    try {
      report = await runBackup(env as never, AFTER_THREE);
    } finally {
      globalThis.fetch = realFetch;
    }
    assert.equal(report.remote, "copied");
    const paths = puts.map((r) => new URL(r.url).pathname);
    assert.equal(paths.at(-1), `/septena-backups-offsite/${manifestKey(DAY)}`);
    assert.ok(paths.includes(`/septena-backups-offsite/${backupKey(DAY, "TaskStore", U1)}`));
    assert.ok(paths.includes(`/septena-backups-offsite/backups/${DAY}/attachments/u/u1/att/a1`));
    assert.ok(puts.every((r) => r.method === "PUT" && new URL(r.url).host === "0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com"));
    assert.match(puts[0]!.headers.get("authorization")!, /^AWS4-HMAC-SHA256 Credential=AKTEST\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
    assert.ok(BACKUPS.data.has(remoteKey(DAY)));
    // A failed copy is tried again on the next tick; a done one is not.
    globalThis.fetch = (async () => { throw new Error("must not copy again"); }) as typeof fetch;
    try {
      const again = await runBackup(env as never, AFTER_THREE + 3_600_000);
      assert.equal(again.remote, undefined);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("derives the AWS SigV4 signing key of the published example", async () => {
    const key = await signingKey("wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY", "20120215", "us-east-1", "iam");
    assert.equal([...key].map((b) => b.toString(16).padStart(2, "0")).join(""),
      "f4780e2d9f65fa895f9c67b32ce1baf0b0d8a43505a000a1a9e090d414db404d");
    const req = await signedPut({ accountId: "a".repeat(32), accessKeyId: "K", secretAccessKey: "S", bucket: "b" }, "x y/z.json", enc.encode("{}") as never, new Date("2026-12-03T04:00:00Z"));
    assert.equal(new URL(req.url).pathname, "/b/x%20y/z.json");
    assert.equal(req.headers.get("x-amz-date"), "20261203T040000Z");
  });
});
