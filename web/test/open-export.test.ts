import assert from "node:assert/strict";
import { crc32 as nodeCrc32 } from "node:zlib";
import test from "node:test";
import { buildOpenExport, foldLine, groupTasksByList, type CoreCall } from "../src/lib/openExport.ts";
import { buildZip, crc32 } from "../src/lib/zip.ts";
import type { StoreSnapshot, TaskRow } from "../src/lib/types.ts";

const NOW = new Date("2026-12-05T10:00:00Z");
const OPTIONS = { now: NOW, noListTitle: "No list" };

function task(id: string, extra: Partial<TaskRow> = {}): TaskRow {
  return { id, title: `Task ${id}`, status: "open", ...extra };
}

function snapshot(partial: Partial<StoreSnapshot>): StoreSnapshot {
  return {
    tasks: [],
    areas: [],
    projects: [],
    checklistItems: [],
    tags: [],
    taskRefs: [],
    convos: [],
    turns: [],
    attachments: [],
    doSessions: [],
    settings: {},
    statDays: [], levelOffers: [], agentRuns: [],
    outbox: [],
    cursor: 0,
    userId: null,
    ...partial,
  } as StoreSnapshot;
}

/** A stand-in for the core: it echoes what the web app sends, in the core's output shapes. */
const calls: { fn: string; input: Record<string, unknown> }[] = [];
const fakeCore: CoreCall = (fn, input) => {
  const i = input as Record<string, unknown>;
  calls.push({ fn, input: i });
  const t = i.task as Record<string, unknown>;
  if (t.title === "bad") throw new Error("core refused");
  if (fn === "taskToJscalendar") return { jscalendar: { "@type": "Task", uid: `${t.id}@septena.app`, title: t.title } };
  if (fn === "taskToVtodo") {
    return {
      vtodo: `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:x\r\nBEGIN:VTODO\r\nUID:${t.id}@septena.app\r\nSUMMARY:${t.title}\r\nEND:VTODO\r\nEND:VCALENDAR\r\n`,
    };
  }
  return { todotxt: `${t.status === "open" ? "" : "x "}${t.title} id:${t.id}` };
};

const base = snapshot({
  areas: [{ id: "a1", title: "Home", position: 1 }],
  projects: [
    { id: "p1", title: "Kitchen, new", status: "active", position: 2 },
    { id: "p2", title: "Garden", status: "active", position: 1 },
  ],
  tasks: [
    task("t1", { project: "p1", position: 2, notes: "n", reminderAt: null, scheduled: "" }),
    task("t2", { project: "p1", position: 1 }),
    task("t3", { project: "p2", status: "done", completedAt: "2026-12-01T09:00:00Z" }),
    task("t4", { area: "a1" }),
    task("t5"),
    task("t6", { project: "p1", deletedAt: "2026-12-02T00:00:00Z" }),
    task("h1", { project: "p1", kind: "heading" }),
  ],
  checklistItems: [{ id: "c1", taskId: "t1", title: "Milk", checked: true, position: 1 }],
});

test("groups follow the lists: project, then area, then no list", () => {
  const groups = groupTasksByList(base, "No list");
  assert.deepEqual(
    groups.map((g) => [g.key, g.tasks.map((t) => t.id)]),
    [
      ["project-p2", ["t3"]],
      ["project-p1", ["t2", "t1"]],
      ["area-a1", ["t4"]],
      ["none", ["t5"]],
    ],
  );
});

test("a task of a deleted project falls back to its area", () => {
  const s = snapshot({
    areas: base.areas,
    projects: [{ id: "p1", title: "Gone", status: "active", deletedAt: "2026-12-01T00:00:00Z" }],
    tasks: [task("t1", { project: "p1", area: "a1" })],
  });
  assert.deepEqual(groupTasksByList(s, "No list").map((g) => g.key), ["area-a1"]);
});

test("JSCalendar: one Group per list, entries from the core", () => {
  calls.length = 0;
  const { file, exported, skipped } = buildOpenExport(base, "jscalendar", fakeCore, OPTIONS);
  assert.equal(file.filename, "septena-jscalendar-2026-12-05.json");
  assert.equal(exported, 5);
  assert.equal(skipped, 0);
  const groups = JSON.parse(file.data as string);
  assert.deepEqual(
    groups.map((g: { title: string; "@type": string }) => [g["@type"], g.title]),
    [
      ["Group", "Garden"],
      ["Group", "Kitchen, new"],
      ["Group", "Home"],
      ["Group", "No list"],
    ],
  );
  assert.deepEqual(
    groups[1].entries.map((e: { uid: string }) => e.uid),
    ["t2@septena.app", "t1@septena.app"],
  );
  assert.ok(calls.every((c) => c.fn === "taskToJscalendar"));
});

test("the core gets rows without empty values, the checklist and a clock", () => {
  calls.length = 0;
  buildOpenExport(base, "jscalendar", fakeCore, OPTIONS);
  const t1 = calls.find((c) => (c.input.task as { id: string }).id === "t1")!;
  assert.ok(!("reminderAt" in (t1.input.task as object)));
  assert.ok(!("scheduled" in (t1.input.task as object)));
  assert.equal(t1.input.now, "2026-12-05T10:00:00.000Z");
  assert.deepEqual(t1.input.checklist, [{ id: "c1", title: "Milk", checked: true, position: 1 }]);
  assert.ok(!("checklist" in calls.find((c) => (c.input.task as { id: string }).id === "t2")!.input));
});

test("ics: several lists make a zip, one calendar per list with its name", () => {
  const { file } = buildOpenExport(base, "ics", fakeCore, OPTIONS);
  assert.equal(file.filename, "septena-ics-2026-12-05.zip");
  const bytes = file.data as Uint8Array;
  const entries = readZip(bytes);
  assert.deepEqual(
    entries.map((e) => e.name),
    ["garden.ics", "kitchen-new.ics", "home.ics", "no-list.ics"],
  );
  const kitchen = entries[1].text;
  assert.ok(kitchen.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Septena//Tasks//EN\r\n"));
  assert.ok(kitchen.includes("X-WR-CALNAME:Kitchen\\, new\r\n"));
  assert.equal(kitchen.match(/BEGIN:VTODO/g)?.length, 2);
  assert.equal(kitchen.match(/BEGIN:VCALENDAR/g)?.length, 1);
  assert.ok(kitchen.endsWith("END:VTODO\r\nEND:VCALENDAR\r\n"));
  for (const e of entries) assert.equal(e.crcOk, true);
});

test("ics: one list is one plain .ics file", () => {
  const s = snapshot({ tasks: [task("t1")] });
  const { file } = buildOpenExport(s, "ics", fakeCore, OPTIONS);
  assert.equal(file.filename, "septena-no-list-2026-12-05.ics");
  assert.equal(typeof file.data, "string");
  assert.ok((file.data as string).includes("X-WR-CALNAME:No list\r\n"));
});

test("ics: two lists with the same name get different file names", () => {
  const s = snapshot({
    projects: [
      { id: "p1", title: "Plan", status: "active", position: 1 },
      { id: "p2", title: "plan", status: "active", position: 2 },
    ],
    tasks: [task("t1", { project: "p1" }), task("t2", { project: "p2" })],
  });
  const names = readZip(buildOpenExport(s, "ics", fakeCore, OPTIONS).file.data as Uint8Array).map((e) => e.name);
  assert.deepEqual(names, ["plan.ics", "plan-2.ics"]);
});

test("todo.txt: open tasks first, then done, with list titles passed to the core", () => {
  calls.length = 0;
  const { file } = buildOpenExport(base, "todotxt", fakeCore, OPTIONS);
  assert.equal(file.filename, "septena-2026-12-05.todo.txt");
  assert.equal(
    file.data,
    ["Task t2 id:t2", "Task t1 id:t1", "Task t4 id:t4", "Task t5 id:t5", "x Task t3 id:t3"].join("\n") + "\n",
  );
  const t1 = calls.find((c) => (c.input.task as { id: string }).id === "t1")!;
  assert.deepEqual(t1.input.names, { project: "Kitchen, new" });
  const t4 = calls.find((c) => (c.input.task as { id: string }).id === "t4")!;
  assert.deepEqual(t4.input.names, { area: "Home" });
});

test("a task the core refuses is skipped and counted; all refused is an error", () => {
  const s = snapshot({ tasks: [task("t1"), task("t2", { title: "bad" })] });
  const result = buildOpenExport(s, "todotxt", fakeCore, OPTIONS);
  assert.equal(result.skipped, 1);
  assert.equal(result.exported, 1);
  assert.equal(result.file.data, "Task t1 id:t1\n");
  const allBad = snapshot({ tasks: [task("t1", { title: "bad" })] });
  assert.throws(() => buildOpenExport(allBad, "jscalendar", fakeCore, OPTIONS), /core refused/);
});

test("no tasks still writes a valid empty file", () => {
  assert.equal(buildOpenExport(snapshot({}), "todotxt", fakeCore, OPTIONS).file.data, "");
  assert.deepEqual(JSON.parse(buildOpenExport(snapshot({}), "jscalendar", fakeCore, OPTIONS).file.data as string), []);
  const ics = buildOpenExport(snapshot({}), "ics", fakeCore, OPTIONS).file.data as string;
  assert.ok(ics.includes("BEGIN:VCALENDAR") && !ics.includes("BEGIN:VTODO"));
});

test("foldLine folds at 75 octets and keeps characters whole", () => {
  const folded = foldLine(`X-WR-CALNAME:${"é".repeat(60)}`);
  const parts = folded.split("\r\n").filter(Boolean);
  assert.ok(parts.length > 1);
  for (const part of parts) assert.ok(new TextEncoder().encode(part).length <= 75);
  assert.equal(parts.map((p, i) => (i === 0 ? p : p.slice(1))).join(""), `X-WR-CALNAME:${"é".repeat(60)}`);
});

test("crc32 matches node's", () => {
  const data = new TextEncoder().encode("The quick brown fox");
  assert.equal(crc32(data), nodeCrc32(data));
});

/** Reads a stored zip back: central directory, then each entry's bytes and CRC. */
function readZip(bytes: Uint8Array): { name: string; text: string; crcOk: boolean }[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = bytes.length - 22;
  assert.equal(view.getUint32(eocd, true), 0x06054b50);
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const out: { name: string; text: string; crcOk: boolean }[] = [];
  for (let i = 0; i < count; i++) {
    assert.equal(view.getUint32(at, true), 0x02014b50);
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.slice(at + 46, at + 46 + nameLength));
    assert.equal(view.getUint32(local, true), 0x04034b50);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.slice(start, start + size);
    out.push({ name, text: new TextDecoder().decode(data), crcOk: nodeCrc32(data) === crc });
    at += 46 + nameLength;
  }
  return out;
}

test("zip: entries read back", () => {
  const zip = buildZip([{ name: "a.txt", data: new TextEncoder().encode("hello") }], NOW);
  assert.deepEqual(readZip(zip), [{ name: "a.txt", text: "hello", crcOk: true }]);
});
