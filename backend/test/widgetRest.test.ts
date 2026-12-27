import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

const { api } = await import("../src/api/routes.ts");
const { issueSession } = await import("../src/api/session.ts");
const { zWidgetSnapshot } = await import("../src/api/widgetRest.ts");
const { REGISTRY_WIDGETS } = await import("../src/generated/registries.ts");

// GET /v1/tasks/widget and the reopen verb (docs/WIDGETS_V2_SPEC.md §5.1,
// ADR 0073 §3, WV1 #1108).

const APP = "app:mac-test";
let n = 0;
const op = (fields: object) => ({ clientOpId: `widget_${++n}`, ...fields }) as never;
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function device() {
  const { store } = await createTestTaskStore();
  const kv = () => ({ get: async () => null, put: async () => {}, delete: async () => {}, list: async () => ({ keys: [], list_complete: true }) });
  const env = {
    API_PUBLIC_URL: "https://api.septena.app",
    APPLE_AUDIENCES: "com.septena.tasks",
    ENTITLEMENT_ENFORCE: "false",
    APPLE_IAP_BUNDLE_IDS: "com.septena.tasks",
    APPLE_IAP_ENVIRONMENTS: "Production,Sandbox",
    SESSION_SIGNING_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
    STATE: kv(), TOKENS: kv(), CLIENTS: kv(),
    TASK_STORE: { idFromName: (name: string) => name, get: () => store },
    ATTACHMENTS: {},
  } as never;
  const session = await issueSession(env, "u_widget_test_1234567890abcdef");
  const headers = {
    Authorization: `Bearer ${session.accessToken}`, "Content-Type": "application/json",
    "X-Septena-Client": "Septena Widget", "X-Septena-TimeZone": "UTC",
  };
  const call = async (method: string, path: string, body?: object, extra: Record<string, string> = {}) => {
    const res = await api.request(`https://api.septena.app${path}`, { method, headers: { ...headers, ...extra }, body: body && JSON.stringify(body) }, env);
    return { status: res.status, headers: res.headers, body: (await res.json()) as Record<string, any> };
  };
  const push = (...ops: object[]) => store.push(ops.map(op), APP);
  const task = (id: string, fields: object = {}) =>
    push({ op: "upsert", entity: "task", id, fields: { title: `Task ${id}`, status: "open", source: "app", ...fields } });
  return { store, call, push, task };
}

describe("widget view: the golden file", () => {
  it("the golden snapshot is valid against the route's response schema", () => {
    const file = JSON.parse(readFileSync(new URL("../../registry/shell-conformance/widget-snapshot.json", import.meta.url), "utf8"));
    assert.ok(file.cases.length > 0);
    for (const c of file.cases) {
      const parsed = zWidgetSnapshot.safeParse(c.snapshot);
      assert.ok(parsed.success, JSON.stringify(parsed.success ? null : parsed.error.issues));
      assert.equal(c.snapshot.source, "server");
    }
  });

  it("a live answer has the golden shape: the same fields, no others", async () => {
    const { call, push, task } = await device();
    const file = JSON.parse(readFileSync(new URL("../../registry/shell-conformance/widget-snapshot.json", import.meta.url), "utf8"));
    const golden = file.cases[0].snapshot;
    push(
      { op: "upsert", entity: "setting", id: "accentColor", fields: { value: "tamarillo" } },
      { op: "upsert", entity: "area", id: "area-work", fields: { title: "Work", emoji: "💼" } },
      { op: "upsert", entity: "tag", id: "tag-deep", fields: { name: "Deep work", color: "tamarillo" } },
    );
    task("t-do", { area: "area-work", today: true, todaySetOn: day(0), starred: true, startTime: "09:00", tags: ["tag-deep"] });
    task("t-late", { area: "area-work", today: true, deadline: day(-3), recurrenceUnit: "week", recurrenceInterval: 1 });
    const { status, body } = await call("GET", "/tasks/widget?lists=smart:today,smart:anytime&done=1");
    assert.equal(status, 200);
    const parsed = zWidgetSnapshot.safeParse(body);
    assert.ok(parsed.success, JSON.stringify(parsed.success ? null : parsed.error.issues));
    assert.deepEqual(Object.keys(body).sort(), Object.keys(golden).filter((k) => k !== "textSizeStep").sort());
    assert.equal(body.source, "server");
    assert.equal(body.version, 2);
    assert.equal(body.accentId, "tamarillo");
    assert.equal(body.textSizeStep, undefined);
    assert.deepEqual(body.tags, [{ id: "tag-deep", title: "Deep work", color: "tamarillo" }]);
    const goldenToday = golden.lists[0];
    const today = body.lists[0];
    assert.deepEqual(Object.keys(today).sort(), Object.keys(goldenToday).sort());
    assert.deepEqual([today.id, today.key, today.kind, today.title, today.symbol], [goldenToday.id, goldenToday.key, goldenToday.kind, goldenToday.title, goldenToday.symbol]);
    const late = today.items.find((i: any) => i.id === "t-late");
    assert.deepEqual(
      [late.box, late.onToday, late.isOverdue, late.repeats, late.placeKind, late.placeEmoji, late.subtitle, late.deadline],
      ["open", true, true, true, "area", "💼", "Work", day(-3)],
    );
    const withDo = today.items.find((i: any) => i.id === "t-do");
    assert.deepEqual([withDo.isStarred, withDo.startTime, withDo.tagIds], [true, "09:00", ["tag-deep"]]);
    assert.ok(body.lists[1].symbol && body.lists[1].kind === "anytime");
  });

  it("an Upcoming row carries its When day raw, for the clients' taskRow.scheduled rule (#1137)", async () => {
    const { call, task } = await device();
    task("t-trip", { scheduled: day(3) });
    const { status, body } = await call("GET", "/tasks/widget?lists=smart:upcoming");
    assert.equal(status, 200);
    const parsed = zWidgetSnapshot.safeParse(body);
    assert.ok(parsed.success, JSON.stringify(parsed.success ? null : parsed.error.issues));
    assert.equal(body.lists[0].items.find((i: any) => i.id === "t-trip")?.scheduled, day(3));
  });
});

describe("widget view: query", () => {
  it("refuses a bad list, an empty list, too many lists and an unknown destination", async () => {
    const { call } = await device();
    for (const q of ["", "lists=", "lists=smart:inbox", "lists=smart:review", "lists=nonsense", "lists=project:", "lists=smart:today&done=2",
      `lists=${Array.from({ length: 9 }, (_, i) => `project:p${i}`).join(",")}`]) {
      const r = await call("GET", `/tasks/widget?${q}`);
      assert.equal(r.status, 400, q);
      assert.equal(r.body.error, "invalid_request");
    }
  });

  it("takes one to eight lists, never caches, and counts a repeated list once", async () => {
    const { call, push } = await device();
    push({ op: "upsert", entity: "area", id: "area-a", fields: { title: "A" } });
    const r = await call("GET", "/tasks/widget?lists=smart:today,smart:upcoming,smart:anytime,smart:starred,area:area-a,project:gone,smart:today");
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("cache-control"), "no-store");
    // The unknown project has no list; the repeat is one list.
    assert.deepEqual(r.body.lists.map((l: any) => l.id), ["smart:today", "smart:upcoming", "smart:anytime", "smart:starred", "area:area-a"]);
    assert.deepEqual(r.body.lists.map((l: any) => l.kind), ["today", "upcoming", "anytime", "starred", "area"]);
    assert.equal(r.body.doing, null);
  });
});

describe("widget view: lists", () => {
  it("puts the Inbox band first on Today and counts it", async () => {
    const { call, task } = await device();
    task("filed", { today: true, todaySetOn: day(0), area: "area-x", position: 1 });
    task("loose", { today: true, todaySetOn: day(0), position: 2 });
    task("proposal", { today: true, todaySetOn: day(0), source: "mcp", sourceClient: "Claude", createdAt: new Date().toISOString() });
    const { body } = await call("GET", "/tasks/widget?lists=smart:today");
    const today = body.lists[0];
    const ids = today.items.map((i: any) => i.id);
    assert.equal(today.count, 3);
    assert.ok(ids.indexOf("proposal") < ids.indexOf("filed"));
    assert.ok(ids.indexOf("loose") < ids.indexOf("filed"));
    assert.equal(today.inboxCount, today.items.filter((i: any) => i.inInbox).length);
    assert.ok(today.inboxCount >= 1);
    const proposal = today.items.find((i: any) => i.id === "proposal");
    assert.equal(proposal.box, "proposal");
    assert.equal(today.items.find((i: any) => i.id === "loose").box, "open");
  });

  it("filters by tag, and the count follows", async () => {
    const { call, push, task } = await device();
    push({ op: "upsert", entity: "tag", id: "tag-a", fields: { name: "Deep" } });
    task("a", { today: true, todaySetOn: day(0), tags: ["tag-a"] });
    task("b", { today: true, todaySetOn: day(0) });
    const all = await call("GET", "/tasks/widget?lists=smart:today");
    assert.equal(all.body.lists[0].count, 2);
    const some = await call("GET", "/tasks/widget?lists=smart:today&tag=tag-a");
    assert.equal(some.body.lists[0].count, 1);
    assert.deepEqual(some.body.lists[0].items.map((i: any) => i.id), ["a"]);
    assert.equal(some.body.lists[0].key, "smart:today#tag:tag-a");
    assert.equal(some.body.lists[0].id, "smart:today");
    const none = await call("GET", "/tasks/widget?lists=smart:today&tag=tag-none");
    assert.deepEqual([none.body.lists[0].count, none.body.lists[0].items.length], [0, 0]);
  });

  it("adds done-today items only with done=1, and only on Today", async () => {
    const { call, task } = await device();
    task("open-1", { today: true, todaySetOn: day(0) });
    task("done-1", { status: "done", completedAt: new Date().toISOString(), today: true });
    task("done-old", { status: "done", completedAt: "2020-01-01T10:00:00Z" });
    const without = await call("GET", "/tasks/widget?lists=smart:today,smart:anytime");
    assert.deepEqual(without.body.lists.map((l: any) => l.doneItems), [[], []]);
    assert.equal(without.body.doneToday, 1);
    const withDone = await call("GET", "/tasks/widget?lists=smart:today,smart:anytime&done=1");
    assert.deepEqual(withDone.body.lists[0].doneItems.map((i: any) => [i.id, i.box]), [["done-1", "done"]]);
    assert.deepEqual(withDone.body.lists[1].doneItems, []);
    assert.equal(withDone.body.lists[0].count, 1);
  });

  it("caps the items at the registry limit and keeps the full count", async () => {
    const { call, push } = await device();
    const total = REGISTRY_WIDGETS.maxItemsPerList + 3;
    push(...Array.from({ length: total }, (_, i) => ({
      op: "upsert", entity: "task", id: `many-${i}`, fields: { title: `Many ${i}`, status: "open", today: true, todaySetOn: day(0), source: "app" },
    })));
    const { body } = await call("GET", "/tasks/widget?lists=smart:today");
    assert.equal(body.lists[0].items.length, REGISTRY_WIDGETS.maxItemsPerList);
    assert.equal(body.lists[0].count, total);
  });

  it("lists a project and an area, with the place on each row", async () => {
    const { call, push, task } = await device();
    push(
      { op: "upsert", entity: "area", id: "area-w", fields: { title: "Work", emoji: "💼" } },
      { op: "upsert", entity: "project", id: "proj-r", fields: { title: "Radar", status: "active", area: "area-w" } },
    );
    task("in-project", { project: "proj-r" });
    task("in-area", { area: "area-w" });
    const { body } = await call("GET", "/tasks/widget?lists=project:proj-r,area:area-w");
    const [project, area] = body.lists;
    assert.deepEqual([project.title, project.count, project.items[0].placeKind, project.items[0].subtitle], ["Radar", 1, "project", "Radar"]);
    assert.equal(area.count, 2);
    assert.equal(area.items.find((i: any) => i.id === "in-area").placeKind, "area");
    assert.equal(area.items.find((i: any) => i.id === "in-project").placeEmoji, "💼");
  });

  it("holds no task notes anywhere in the answer", async () => {
    const { call, task } = await device();
    task("secret", { today: true, todaySetOn: day(0), notes: "PRIVATE NOTE TEXT" });
    task("secret-done", { status: "done", completedAt: new Date().toISOString(), notes: "PRIVATE DONE NOTE" });
    const res = await api.request("https://api.septena.app/tasks/widget", {});
    assert.ok(res.status >= 400);
    const { body } = await call("GET", "/tasks/widget?lists=smart:today,smart:anytime&done=1");
    const text = JSON.stringify(body);
    assert.ok(!text.includes("PRIVATE"));
    assert.ok(!("notes" in body.lists[0].items[0]));
  });

  it("reports the Do and the done count", async () => {
    const { call, task, push } = await device();
    task("a", { today: true, todaySetOn: day(0) });
    push({ op: "upsert", entity: "doSession", id: "do-1", fields: { taskId: "a", startedAt: new Date().toISOString(), plannedMinutes: 30 } });
    const { body } = await call("GET", "/tasks/widget?lists=smart:today");
    assert.deepEqual([body.doing.sessionId, body.doing.taskId, body.doing.title, body.doing.plannedMinutes], ["do-1", "a", "Task a", 30]);
    assert.ok(!/\.\d+Z$/.test(body.doing.startedAt) && !/\.\d+Z$/.test(body.updatedAt));
    assert.ok(zWidgetSnapshot.safeParse(body).success);
  });
});

describe("reopen verb", () => {
  it("reopens a task done today, and a retry with the same key writes nothing new", async () => {
    const { store, call, task } = await device();
    task("a", { today: true, todaySetOn: day(0) });
    assert.equal((await call("POST", "/tasks/a/complete")).status, 200);
    assert.equal(store.readTask("a")!.task.status, "done");
    const first = await call("POST", "/tasks/a/reopen", {}, { "Idempotency-Key": "reopen-key-0001" });
    assert.equal(first.status, 200);
    const row = store.readTask("a")!.task;
    assert.equal(row.status, "open");
    assert.equal(row.completedAt ?? null, null);
    const rev = store.readTask("a")!.task.rev;
    const again = await call("POST", "/tasks/a/reopen", {}, { "Idempotency-Key": "reopen-key-0001" });
    assert.equal(again.status, 200);
    assert.equal(again.headers.get("Idempotent-Replayed"), "true");
    assert.equal(store.readTask("a")!.task.rev, rev);
  });

  it("refuses a task that is not done with 409, and an unknown task with 404", async () => {
    const { call, task } = await device();
    task("open-task");
    const open = await call("POST", "/tasks/open-task/reopen");
    assert.equal(open.status, 409);
    assert.equal(open.body.error, "rejected");
    assert.equal((await call("POST", "/tasks/no-such-task/reopen")).status, 404);
  });

  it("puts the task back on the widget's list", async () => {
    const { call, task } = await device();
    task("a", { today: true, todaySetOn: day(0) });
    await call("POST", "/tasks/a/complete");
    const done = await call("GET", "/tasks/widget?lists=smart:today&done=1");
    assert.deepEqual([done.body.lists[0].count, done.body.lists[0].doneItems.length], [0, 1]);
    await call("POST", "/tasks/a/reopen");
    const back = await call("GET", "/tasks/widget?lists=smart:today&done=1");
    assert.deepEqual([back.body.lists[0].count, back.body.lists[0].doneItems.length, back.body.doneToday], [1, 0, 0]);
  });
});

describe("reopen of a repeating task (#1129)", () => {
  const daily = { today: true, todaySetOn: day(0), scheduled: day(0), recurrenceUnit: "day", recurrenceInterval: 1 };
  const openRows = (store: Awaited<ReturnType<typeof device>>["store"]) =>
    store.readTasks("open", 500).rows.filter((r: any) => r.title === "Task r");

  it("removes the untouched spawned copy: one open copy remains", async () => {
    const { store, call, task } = await device();
    task("r", daily);
    const done = await call("POST", "/tasks/r/complete");
    assert.equal(done.status, 200);
    assert.equal(openRows(store).length, 1);
    const res = await call("POST", "/tasks/r/reopen");
    assert.equal(res.status, 200);
    const open = openRows(store);
    assert.deepEqual(open.map((r: any) => r.id), ["r"]);
    assert.equal(store.readTask("r")!.task.status, "open");
  });

  it("complete, undo, complete again: one open copy, no warning, three cycles (#1132)", async () => {
    const { store, call, task } = await device();
    task("r", daily);
    for (let i = 0; i < 3; i++) {
      const done = await call("POST", "/tasks/r/complete");
      assert.equal(done.status, 200);
      assert.equal(done.body.recurrenceWarning, undefined);
      const open = openRows(store);
      assert.equal(open.length, 1);
      assert.notEqual(open[0].id, "r");
      assert.equal((await call("POST", "/tasks/r/reopen")).status, 200);
      assert.deepEqual(openRows(store).map((r: any) => r.id), ["r"]);
    }
    const last = await call("POST", "/tasks/r/complete");
    assert.equal(last.body.recurrenceWarning, undefined);
    assert.equal(openRows(store).length, 1);
  });

  it("a later occurrence also comes back after an undo and a second completion", async () => {
    const { store, call, task } = await device();
    task("r", daily);
    await call("POST", "/tasks/r/complete");
    const second = openRows(store)[0].id;
    await call("POST", `/tasks/${second}/complete`);
    const third = openRows(store)[0].id;
    await call("POST", `/tasks/${second}/reopen`);
    assert.deepEqual(openRows(store).map((r: any) => r.id), [second]);
    await call("POST", `/tasks/${second}/complete`);
    assert.deepEqual(openRows(store).map((r: any) => r.id), [third]);
  });

  /// The create a device sends when it completes `source`, stamped `createdAt`.
  const spawnOf = (row: any, createdAt: string) => ({
    op: "upsert", entity: "task", id: row.id,
    fields: {
      title: row.title, status: "open", createdAt, scheduled: row.scheduled, recurrenceSeriesID: row.recurrenceSeriesID,
      recurrenceUnit: row.recurrenceUnit, recurrenceInterval: row.recurrenceInterval,
    },
  });
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

  it("an offline completion from before the delete does not bring the repeat back (#1905)", async () => {
    const { store, call, push, task } = await device();
    task("r", daily);
    await call("POST", "/tasks/r/complete");
    const spawned = openRows(store)[0];
    push({ op: "delete", entity: "task", id: spawned.id });
    push({ op: "upsert", entity: "task", id: "r", fields: { status: "done", completedAt: ago(60) } }, spawnOf(spawned, ago(60)));
    assert.deepEqual(openRows(store), []);
  });

  it("complete, undo and complete offline, sent at once, keeps the repeat (#1905)", async () => {
    const { store, call, push, task } = await device();
    task("r", daily);
    await call("POST", "/tasks/r/complete");
    const spawned = openRows(store)[0];
    push(
      { op: "upsert", entity: "task", id: "r", fields: { status: "open", completedAt: null } },
      { op: "delete", entity: "task", id: spawned.id },
      { op: "upsert", entity: "task", id: "r", fields: { status: "done", completedAt: ago(60) } },
      spawnOf(spawned, ago(60)),
    );
    assert.deepEqual(openRows(store).map((r: any) => r.id), [spawned.id]);
    // A person then deletes it: the undo from before no longer counts.
    push({ op: "delete", entity: "task", id: spawned.id });
    push(spawnOf(spawned, ago(30)));
    assert.deepEqual(openRows(store), []);
  });

  it("a stale edit of a deleted occurrence stays dropped", async () => {
    const { store, call, push, task } = await device();
    task("r", daily);
    await call("POST", "/tasks/r/complete");
    const spawned = openRows(store).find((r: any) => r.id !== "r")!;
    await call("POST", "/tasks/r/reopen");
    await push({ op: "upsert", entity: "task", id: spawned.id, fields: { title: "Task r", notes: "late" } });
    assert.equal(openRows(store).length, 1);
  });

  it("keeps both when the spawned copy was edited", async () => {
    const { store, call, push, task } = await device();
    task("r", daily);
    await call("POST", "/tasks/r/complete");
    const spawned = openRows(store).find((r: any) => r.id !== "r")!;
    await push({ op: "upsert", entity: "task", id: spawned.id, fields: { title: "Task r", notes: "edited" } });
    assert.equal((await call("POST", "/tasks/r/reopen")).status, 200);
    assert.equal(openRows(store).length, 2);
    assert.equal(store.readTask("r")!.task.status, "open");
  });

  it("keeps both when the spawned copy was completed", async () => {
    const { store, call, task } = await device();
    task("r", daily);
    await call("POST", "/tasks/r/complete");
    const spawned = openRows(store).find((r: any) => r.id !== "r")!;
    await call("POST", `/tasks/${spawned.id}/complete`);
    assert.equal((await call("POST", "/tasks/r/reopen")).status, 200);
    assert.equal(store.readTask(spawned.id as string)!.task.status, "done");
    assert.equal(store.readTask("r")!.task.status, "open");
  });
});

describe("assignment on the widget route (#1129)", () => {
  it("leaves out a task assigned to another member of a shared project", async () => {
    const { store, call, push, task } = await device();
    push({ op: "upsert", entity: "project", id: "proj-s", fields: { title: "Shared", status: "active" } });
    task("mine", { today: true, todaySetOn: day(0), project: "proj-s", assignedTo: "me-id" });
    task("theirs", { today: true, todaySetOn: day(0), project: "proj-s", assignedTo: "ben-id" });
    task("plain", { today: true, todaySetOn: day(0) });
    for (const [id, who] of [["mine", "me-id"], ["theirs", "ben-id"]]) {
      (store as any).sql.exec("UPDATE tasks SET assignedTo = ?, assignedBy = ? WHERE id = ?", who, "me-id", id);
    }
    (store as any).listShares = () => [{
      id: "s1", projectId: "proj-s", role: "owner", memberId: "me-id",
      info: { id: "s1", role: "owner", me: "me-id", members: [{ id: "me-id", name: "Me" }, { id: "ben-id", name: "Ben" }] },
    }];
    const { status, body } = await call("GET", "/tasks/widget?lists=smart:today,smart:starred,project:proj-s");
    assert.equal(status, 200);
    const ids = (i: number) => body.lists[i].items.map((x: any) => x.id).sort();
    assert.deepEqual(ids(0), ["mine", "plain"]);
    assert.deepEqual(ids(2), ["mine"]);
  });
});

