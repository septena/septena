import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseImportFile, type ParsedBackupPreview } from "../src/lib/export.ts";
import { SETTINGS_REGISTRY, registryText } from "../src/lib/generated/registries.ts";
import { WebSyncEngine } from "../src/lib/sync/engine.ts";
import type { LocalStore, LocalMutation } from "../src/lib/store/db.ts";
import { ApiError, type SeptenaApiClient } from "../src/lib/api/client.ts";
import type { OutboxOp, StoreSnapshot } from "../src/lib/types.ts";
import { BackupZipError, buildZip, isSafeZipPath, readZipEntries, readZipFile } from "../src/lib/zip.ts";

// Zipped the way Export zips it (NSFileCoordinator), with one folder around the bundle.
const FIXTURE = new Uint8Array(readFileSync(new URL("./fixtures/export-bundle.zip", import.meta.url)));
const FILE = "septena-tasks-2026-12-21/attachments/a1-note.txt";

/** The fixture with the central directory record of `name` changed. */
function patched(name: string, change: (view: DataView, record: number) => void): Uint8Array {
  const zip = new Uint8Array(FIXTURE);
  const view = new DataView(zip.buffer);
  for (let at = 0; at + 46 <= zip.length; at++) {
    if (view.getUint32(at, true) !== 0x02014b50) continue;
    const length = view.getUint16(at + 28, true);
    if (new TextDecoder().decode(zip.subarray(at + 46, at + 46 + length)) !== name) continue;
    change(view, at);
    return zip;
  }
  throw new Error(`no ${name} in the fixture`);
}

const restore = (zip: Uint8Array) => parseImportFile(new Blob([new Uint8Array(zip)]));

const refusedAs = (id: string) => (err: unknown) => err instanceof BackupZipError && err.copyId === id;
const bytes = (text: string) => new TextEncoder().encode(text);

test("an Export .zip maps tables and attachment_files", async () => {
  const preview = await restore(FIXTURE);
  assert.equal(preview.areas.length, 1);
  assert.equal(preview.tasks[0].id, "t1");
  assert.equal(preview.checklistItems[0].taskId, "t1");
  const [file] = preview.attachments ?? [];
  assert.deepEqual(
    [file.id, file.taskId, file.filename, file.contentType, file.byteCount],
    ["a1", "t1", "note.txt", "text/plain", 400],
  );
  assert.equal(new TextDecoder().decode(await file.read()), "septena\n".repeat(50));
});

test("unsafe paths refuse the whole archive", async () => {
  for (const start of ["../", "/", "\\", "C:"]) {
    const zip = patched(FILE, (view, at) => {
      new Uint8Array(view.buffer).set(new TextEncoder().encode(start), at + 46);
    });
    assert.throws(() => readZipEntries(zip), refusedAs("zipUnsafePath"), start);
    await assert.rejects(restore(zip), refusedAs("zipUnsafePath"), start);
  }
  assert.equal(isSafeZipPath("attachments/a..b"), true);
});

test("a wrong CRC or size refuses the whole archive", async () => {
  for (const offset of [16, 24]) {
    const zip = patched(FILE, (view, at) => view.setUint32(at + offset, view.getUint32(at + offset, true) + 1, true));
    await assert.rejects(readZipFile(zip, readZipEntries(zip).get(FILE)!, 1 << 20), refusedAs("zipDamaged"));
    await assert.rejects(restore(zip), refusedAs("zipDamaged"));
  }
});

test("ZIP64 marks refuse the whole archive", async () => {
  // Compressed size, size and local offset of an entry, then the end record's count and directory offset.
  for (const offset of [20, 24, 42]) {
    const zip = patched(FILE, (view, at) => view.setUint32(at + offset, 0xffffffff, true));
    await assert.rejects(restore(zip), refusedAs("zipTooLarge"), `entry offset ${offset}`);
  }
  const end = FIXTURE.length - 22;
  const count = new Uint8Array(FIXTURE);
  new DataView(count.buffer).setUint16(end + 10, 0xffff, true);
  await assert.rejects(restore(count), refusedAs("zipTooLarge"));
  const directory = new Uint8Array(FIXTURE);
  new DataView(directory.buffer).setUint32(end + 16, 0xffffffff, true);
  await assert.rejects(restore(directory), refusedAs("zipTooLarge"));
});

test("every refusal carries a registry string that has a translation", async () => {
  const tasks = "septena-tasks.json";
  const row = JSON.stringify({ attachment_files: [{ id: "a1" }], tables: { task: [{ id: "t1", title: "A" }] } });
  await assert.rejects(restore(bytes("PK, then no archive at all")), refusedAs("zipDamaged"));
  await assert.rejects(restore(buildZip([{ name: tasks, data: bytes("not json") }])), refusedAs("zipDamaged"));
  await assert.rejects(restore(buildZip([{ name: "septena-tasks.md", data: bytes("# A") }])), refusedAs("noTasksFile"));
  await assert.rejects(restore(buildZip([{ name: tasks, data: bytes(row) }])), refusedAs("zipBadRow"));
  for (const id of ["zipDamaged", "zipUnsafePath", "zipTooLarge", "zipBadRow", "noTasksFile", "importAttachmentsSkipped"]) {
    const label = SETTINGS_REGISTRY.copy.backup_import.find((entry) => entry.id === id)?.label;
    assert.ok(label, id);
    assert.notEqual(registryText(label, "nl"), label, id);
  }
});

// ---- The engine's restore, over an in-memory store ----

type PushResult = { status: "applied" } | { status: "rejected"; reason: string };

/** Restores two files into an empty account; `push` and `upload` answer for the server. */
async function restoreTwoFiles(push: (id: string) => PushResult, upload: (id: string) => void = () => {}, extra: Partial<ParsedBackupPreview> = {}) {
  const snap = {
    tasks: [], areas: [], projects: [], checklistItems: [], tags: [], taskRefs: [], convos: [], turns: [],
    attachments: [], doSessions: [], settings: {}, statDays: [], levelOffers: [], agentRuns: [], outbox: [], cursor: 0, userId: "u1", lastSyncedAt: null,
  } as StoreSnapshot;
  const store = {
    loadSnapshot: async () => structuredClone(snap),
    commitLocalAndQueue: async (mutations: LocalMutation[], ops: OutboxOp[]) => {
      for (const m of mutations) {
        const list = { area: snap.areas, task: snap.tasks, checklistItem: snap.checklistItems, doSession: snap.doSessions, attachment: snap.attachments }[m.entity as string];
        (list as unknown[] | undefined)?.push(m.row);
      }
      snap.outbox.push(...ops);
    },
  };
  const pushed: string[] = [];
  const api = {
    push: async (ops: OutboxOp[]) => {
      const op = ops[0] as Extract<OutboxOp, { op: "upsert" }>;
      pushed.push(op.id);
      return { results: [{ clientOpId: op.clientOpId, ...push(op.id) }] };
    },
    uploadAttachmentBytes: async (id: string) => {
      upload(id);
      return { rev: 1 };
    },
  };
  const engine = new WebSyncEngine(api as unknown as SeptenaApiClient, store as unknown as LocalStore);
  await engine.loadFromDisk();
  engine.stop();
  const preview = await restore(FIXTURE);
  const [file] = preview.attachments ?? [];
  const run = () => engine.importBackup({ ...preview, ...extra, attachments: [file, { ...file, id: "a2" }] });
  return { result: await run(), again: run, pushed, snap };
}

test("a plan without file sync restores the tasks and skips every file", async () => {
  const { result, pushed, snap } = await restoreTwoFiles(() => ({ status: "rejected", reason: "attachments_not_in_plan" }));
  assert.equal(result.skippedAttachments, 2);
  assert.ok(result.imported > 0);
  assert.deepEqual(snap.tasks.map((t) => t.id), ["t1"]);
  assert.equal(snap.attachments.length, 0);
  assert.deepEqual(pushed, ["a1"], "the plan answer holds for the rest");
});

test("one refused file does not stop the others, and a second restore tries it again", async () => {
  let full = true;
  const { result, again, snap } = await restoreTwoFiles(
    () => ({ status: "applied" }),
    (id) => {
      if (id === "a1" && full) throw new ApiError(402, "attachment_quota");
    },
  );
  assert.equal(result.skippedAttachments, 1);
  assert.deepEqual(snap.attachments.map((a) => a.id), ["a2"]);
  full = false;
  assert.deepEqual(await again(), { imported: 1, skippedAttachments: 0 });
  assert.deepEqual(await again(), { imported: 0, skippedAttachments: 0 });
});

test("a Do session comes back once, and one without its task is dropped", async () => {
  const backup = {
    septena_export_version: 1,
    tables: {
      area: [{ id: "ar1", title: "Home" }],
      task: [{ id: "t1", title: "One", status: "open" }],
      do_session: [
        { id: "d1", taskID: "t1", startedAt: "2026-12-20T09:00:00Z", plannedMinutes: 9999, exit: "" },
        { id: "d2", taskID: "gone", startedAt: "2026-12-20T09:00:00Z" },
        { id: "d3", taskID: "t1", startedAt: "nope" },
      ],
    },
  };
  const parsed = await parseImportFile(new Blob([JSON.stringify(backup)]));
  assert.equal(parsed.doSessions?.length, 2);
  const [d] = parsed.doSessions ?? [];
  assert.deepEqual([d.plannedMinutes, d.endedAt, d.exit, d.lapsed], [240, d.startedAt, "stopped", false]);
  const { result, again, snap } = await restoreTwoFiles(() => ({ status: "applied" }), () => {}, { doSessions: parsed.doSessions });
  assert.ok(result.imported > 0);
  assert.deepEqual(snap.doSessions.map((x) => x.id), ["d1"]);
  assert.equal((await again()).imported, 0);
  assert.deepEqual(snap.doSessions.map((x) => x.id), ["d1"]);
});
