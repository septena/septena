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
  runBackup, runRestoreTest, restoreOne, checkBackupAge, backupKey, manifestKey, progressKey, kvKey, BACKUP_STALE_MS,
} = await import("../src/backups/run.ts");
const { importSqlState } = await import("../src/backups/snapshot.ts");

/// An in-memory R2 bucket: the calls the backup makes.
function memoryBucket(seed: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(seed));
  const object = (key: string) => {
    const text = data.get(key)!;
    return {
      key,
      size: text.length,
      body: text,
      httpMetadata: {},
      customMetadata: {},
      text: async () => text,
    };
  };
  return {
    data,
    async put(key: string, value: unknown) {
      data.set(key, typeof value === "string" ? value : String(value));
    },
    async get(key: string) { return data.has(key) ? object(key) : null; },
    async head(key: string) { return data.has(key) ? { key } : null; },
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

    const manifest = JSON.parse(BACKUPS.data.get(manifestKey(DAY))!);
    assert.equal(manifest.stores.TaskStore.objects, 2);
    assert.ok(manifest.stores.TaskStore.rows >= 3);
    assert.equal(manifest.stores.ProjectStore.objects, 1);
    assert.equal(manifest.stores.AccountStore.objects, 1);
    assert.equal(manifest.stores.SupportStore.objects, 1);
    assert.equal(manifest.stores["R2 septena-attachments"].objects, 2);
    // Sessions and OAuth tokens are made again: only the kept prefixes go.
    assert.equal(manifest.stores["KV TOKENS"].keys, 2);
    assert.equal(manifest.stores["KV CLIENTS"].keys, 1);
    const tokens = JSON.parse(BACKUPS.data.get(kvKey(DAY, "TOKENS"))!);
    assert.deepEqual(tokens.entries.map((e: { name: string }) => e.name).sort(), ["ent-aat:abc", "trial-used:u1"]);

    const u1 = JSON.parse(BACKUPS.data.get(backupKey(DAY, "TaskStore", U1))!);
    assert.equal(u1.version, 1);
    assert.equal(u1.tables.tasks.length, 2);

    // A later tick finds the manifest and does nothing.
    const again = await runBackup(env as never, AFTER_THREE + 3_600_000);
    assert.deepEqual([again.done, again.saved], [true, 0]);
  });

  it("goes on from progress.json and skips objects already saved", async () => {
    const { env, BACKUPS } = await harness();
    await runBackup(env as never, AFTER_THREE);
    BACKUPS.data.delete(manifestKey(DAY));
    const progress = JSON.parse(BACKUPS.data.get(progressKey(DAY))!);
    delete progress.objects[backupKey(DAY, "TaskStore", U2)];
    BACKUPS.data.set(progressKey(DAY), JSON.stringify(progress));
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
    const report = await runRestoreTest(env as never, {}, AFTER_THREE + 60_000);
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
    const manifest = JSON.parse(BACKUPS.data.get(manifestKey(DAY))!);
    const entry = manifest.objects.find((o: { key: string }) => o.key === backupKey(DAY, "TaskStore", U1));
    const snapshot = JSON.parse(BACKUPS.data.get(entry.key)!);
    snapshot.tables.tasks.pop();
    BACKUPS.data.set(entry.key, JSON.stringify(snapshot));
    const check = await restoreOne(env as never, DAY, "TaskStore", U1, "throwaway", entry);
    assert.equal(check.ok, false);
    assert.ok(check.problems.some((p) => p.startsWith("tasks ")), check.problems.join("; "));
    const report = await runRestoreTest(env as never, { day: DAY });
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
    const check = await restoreOne(env as never, DAY, "TaskStore", U2, "live");
    assert.equal(check.ok, true, check.problems.join("; "));
    const { db } = await tasks.made.get(U2)!;
    const ids = (db as { prepare(s: string): { all(): Array<{ id: string }> } }).prepare("SELECT id FROM tasks ORDER BY id").all();
    assert.deepEqual(ids.map((r) => r.id), [`${U2}-t0`]);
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
