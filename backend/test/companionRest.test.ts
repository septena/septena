import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

async function harness() {
  const { store } = await createTestTaskStore();
  const rpc = {
    readTasks: async (status: "open" | "done", limit: number) => store.readTasks(status, limit),
    readReviewTasks: async (limit: number) => store.readReviewTasks(limit),
    readOpenQuestions: async (limit: number) => store.readOpenQuestions(limit),
    readAreas: async (limit: number) => store.readAreas(limit),
    readProjects: async (status: "active" | "done" | "cancelled" | "all", limit: number) => store.readProjects(status, limit),
    readCompanionMeta: async (nowIso: string) => store.readCompanionMeta(nowIso),
  };
  return { store, rpc };
}

describe("POSIX timezone derivation for companion MCUs (tz.ts)", () => {
  it("computes UTC offsets and POSIX TZ strings across DST and fixed zones", async () => {
    const { posixTzFor, utcOffsetMinutes } = await import("../src/tz.ts");
    const winter = new Date("2026-01-15T12:00:00Z");
    const summer = new Date("2026-07-15T12:00:00Z");

    assert.equal(utcOffsetMinutes("UTC", winter), 0);
    assert.equal(posixTzFor("UTC", winter), "UTC0");

    assert.equal(utcOffsetMinutes("Asia/Tokyo", winter), 540);
    assert.equal(posixTzFor("Asia/Tokyo", winter), "STD-9");

    assert.equal(utcOffsetMinutes("Asia/Kolkata", winter), 330);
    assert.equal(posixTzFor("Asia/Kolkata", winter), "STD-5:30");

    assert.equal(utcOffsetMinutes("Europe/Amsterdam", winter), 60);
    assert.equal(utcOffsetMinutes("Europe/Amsterdam", summer), 120);
    assert.equal(posixTzFor("Europe/Amsterdam", winter), "STD-1DST,M3.5.0,M10.5.0/3");

    assert.equal(utcOffsetMinutes("America/New_York", winter), -300);
    assert.equal(utcOffsetMinutes("America/New_York", summer), -240);
    assert.equal(posixTzFor("America/New_York", winter), "STD5DST,M3.2.0,M11.1.0");

    assert.equal(posixTzFor("Not/AZone", winter), "UTC0");
  });
});

describe("CD5 Companion Snapshot API (/v1/companion/snapshot)", () => {
  it("builds a zero-note snapshot with server-decided states, attention queue, witness events, and week", async () => {
    const { store, rpc } = await harness();
    const { todayYMD, addDaysYMD } = await import("../src/tz.ts");
    const { buildCompanionSnapshot } = await import("../src/api/companionRest.ts");
    const tz = "Europe/Amsterdam";
    const now = new Date();
    const nowIso = now.toISOString();
    const today = todayYMD(tz);
    const yesterday = addDaysYMD(today, -1);
    const inThreeDays = addDaysYMD(today, 3);

    store.push([
      { clientOpId: "s1", op: "upsert", entity: "setting", id: "homeTimezone", fields: { value: tz } },
      { clientOpId: "s2", op: "upsert", entity: "setting", id: "accentColor", fields: { value: "persimmon" } },
      { clientOpId: "a1", op: "upsert", entity: "area", id: "area-work", fields: { title: "Work", emoji: "🧬" } },
      { clientOpId: "p1", op: "upsert", entity: "project", id: "proj-radar", fields: { title: "Radar", status: "active", area: "area-work" } },
      // 1. Open task due today + waitingOn + workedOnToday
      {
        clientOpId: "t1", op: "upsert", entity: "task", id: "task-wait",
        fields: {
          title: "Chase Anna on contract", notes: "SECRET PRIVATE NOTE", status: "open",
          area: "area-work", today: true, todaySetOn: today, deadline: today,
          waitingOn: "Anna", waitingSince: yesterday, source: "app", acknowledgedAt: nowIso,
        },
      },
      // Stopped Do session today on task-wait
      {
        clientOpId: "d1", op: "upsert", entity: "doSession", id: "do-stopped",
        fields: { taskId: "task-wait", startedAt: nowIso, endedAt: nowIso, exit: "stopped", lapsed: false },
      },
      // 2. Open task past due + stuck via deferCount >= 3 + actively claimed by agent (working)
      {
        clientOpId: "t2", op: "upsert", entity: "task", id: "task-work",
        fields: {
          title: "Ship API docs", notes: "ANOTHER SECRET NOTE", status: "open",
          project: "proj-radar", today: true, todaySetOn: today, deadline: yesterday,
          deferCount: 3, source: "mcp", sourceClient: "Claude", createdAt: nowIso,
        },
      },
      {
        clientOpId: "c2", op: "upsert", entity: "convo", id: "task-work",
        fields: { assignee: "claude" },
      },
      // 3. Open task with an agent Question (5 options -> truncated to 4 + moreOptions)
      {
        clientOpId: "t3", op: "upsert", entity: "task", id: "task-q",
        fields: { title: "Pick conference hotel", notes: "PRIVATE Q NOTE", status: "open", today: true, todaySetOn: today, source: "app", createdAt: nowIso },
      },
      {
        clientOpId: "q3", op: "appendTurn", taskId: "task-q",
        turn: {
          seq: 1, role: "provider", step: "decide",
          question: "Which hotel fits best?",
          options: ["A", "B", "C", "D", "E"],
          ts: nowIso,
        },
      },
      // 4. Open task in Finished work (Review)
      {
        clientOpId: "t4", op: "upsert", entity: "task", id: "task-rev",
        fields: { title: "Draft investor update", status: "open", today: true, todaySetOn: today, source: "app" },
      },
      {
        clientOpId: "c4", op: "upsert", entity: "convo", id: "task-rev",
        fields: { assignee: "claude", endState: "needs_verify", endStateNote: "Ready for a quick read." },
      },
      // 5. Done today
      {
        clientOpId: "t5", op: "upsert", entity: "task", id: "task-done",
        fields: { title: "Order coffee beans", status: "done", completedAt: `${today}T09:15:00`, area: "area-work", source: "app" },
      },
      // 6. Let go today (human cancel)
      {
        clientOpId: "t6", op: "upsert", entity: "task", id: "task-letgo",
        fields: { title: "Re-index old bookmarks", status: "cancelled", dropReason: "user", completedAt: `${today}T10:00:00`, source: "app" },
      },
      // 7. Automated fade (open with fadedAt) — must NOT appear in letGoTodayCount or let_go events
      {
        clientOpId: "t7", op: "upsert", entity: "task", id: "task-faded",
        fields: { title: "Learn Esperanto", status: "open", fadedAt: nowIso, source: "app" },
      },
      // 8. Upcoming task in 3 days with deadline
      {
        clientOpId: "t8", op: "upsert", entity: "task", id: "task-up",
        fields: { title: "Renew passport", status: "open", scheduled: inThreeDays, deadline: inThreeDays, source: "app" },
      },
    ], "app:test");

    // Claim task-work so it is actively `working`
    const claimRes = store.claim("task-work", "claude", 1800_000, "mcp:claude", null);
    assert.equal(claimRes.ok, true);

    const meta = await rpc.readCompanionMeta(nowIso);
    const [open, done, reviewData, questionData, areas, projects] = await Promise.all([
      rpc.readTasks("open", 500),
      rpc.readTasks("done", 200),
      rpc.readReviewTasks(100),
      rpc.readOpenQuestions(100),
      rpc.readAreas(500),
      rpc.readProjects("active", 500),
    ]);

    const snap = buildCompanionSnapshot({
      now,
      timeZone: tz,
      includeWeek: true,
      meta,
      openRows: open.rows,
      doneRows: done.rows,
      reviewData,
      questionData,
      areas,
      projects,
    });

    // Zero task notes anywhere in output (ADR 0034)
    const raw = JSON.stringify(snap);
    assert.ok(!raw.includes("SECRET PRIVATE NOTE"), "must never leak task notes");
    assert.ok(!raw.includes("ANOTHER SECRET NOTE"), "must never leak task notes");
    assert.ok(!raw.includes("PRIVATE Q NOTE"), "must never leak task notes");

    // Account block
    assert.equal(snap.schemaVersion, 1);
    assert.equal(snap.account.timeZone, tz);
    assert.equal(snap.account.accent.id, "persimmon");
    assert.equal(snap.account.dailyReviewTime, "18:00");
    assert.ok(snap.account.posixTz.startsWith("STD-1DST"), snap.account.posixTz);

    // Summary counts
    assert.equal(snap.summary.openCount, 4);
    assert.equal(snap.summary.doneTodayCount, 1);
    assert.equal(snap.summary.letGoTodayCount, 1);
    assert.equal(snap.summary.reviewCount, 1);
    assert.equal(snap.summary.questionCount, 1);
    assert.equal(snap.summary.workingCount, 1);
    assert.equal(snap.summary.dueTodayCount, 1);
    assert.equal(snap.summary.pastDueCount, 1);

    // Server-decided flags on todayItems
    const byId = new Map(snap.todayItems.map((i) => [i.id, i]));
    const waitItem = byId.get("task-wait")!;
    assert.equal(waitItem.dueState, "today");
    assert.equal(waitItem.waitingOn, "Anna");
    assert.equal(waitItem.workedOnToday, true);
    assert.equal(waitItem.area, "Work");
    assert.equal(waitItem.areaEmoji, "🧬");

    const workItem = byId.get("task-work")!;
    assert.equal(workItem.dueState, "past");
    assert.equal(workItem.stuck, true);
    assert.equal(workItem.working, true);
    assert.equal(workItem.area, "Work");
    assert.equal(workItem.areaEmoji, "🧬");

    const revItem = byId.get("task-rev")!;
    assert.equal(revItem.review, true);

    const qItem = byId.get("task-q")!;
    assert.equal(qItem.review, true);

    const doneItem = byId.get("task-done")!;
    assert.equal(doneItem.status, "done");

    // Attention queue: question first, then review
    assert.equal(snap.attention.length, 2);
    assert.equal(snap.attention[0].kind, "question");
    assert.equal(snap.attention[0].eventKey, "task-q:q:1");
    assert.deepEqual(snap.attention[0].options, ["A", "B", "C", "D"]);
    assert.equal(snap.attention[0].moreOptions, true);
    assert.equal(snap.attention[1].kind, "review");
    assert.ok(snap.attention[1].eventKey.startsWith("task-rev:r:"));
    assert.equal(snap.attention[1].prompt, "Ready for a quick read.");

    // Typed witness events include done, let_go (human only), and added (with agentName)
    const kinds = new Set(snap.events.map((e) => e.kind));
    assert.ok(kinds.has("done"));
    assert.ok(kinds.has("let_go"));
    assert.ok(kinds.has("added"));
    assert.ok(!snap.events.some((e) => e.taskId === "task-faded"), "automated fade must not emit let_go event");
    const agentAdded = snap.events.find((e) => e.kind === "added" && e.taskId === "task-work");
    assert.equal(agentAdded?.actor, "agent");
    assert.equal(agentAdded?.actorName, "Claude");

    // Week ahead (7 days from tomorrow)
    assert.equal(snap.week?.length, 7);
    const day3 = snap.week!.find((d) => d.date === inThreeDays)!;
    assert.equal(day3.count, 1);
    assert.equal(day3.due, true);
    assert.deepEqual(day3.titles, ["Renew passport"]);
  });

  it("supports ETag / If-None-Match 304 and invalidates when state changes", async () => {
    const { store, rpc } = await harness();
    const { handleCompanionSnapshot } = await import("../src/api/companionRest.ts");
    const app = new Hono();
    app.get("/snapshot", (c) => handleCompanionSnapshot(c as never, rpc as never));

    store.push([
      { clientOpId: "t1", op: "upsert", entity: "task", id: "task-1", fields: { title: "First", status: "open", today: true } },
    ], "app:test");

    const res1 = await app.request("/snapshot");
    assert.equal(res1.status, 200);
    const etag1 = res1.headers.get("ETag");
    assert.ok(etag1?.startsWith('W/"c2-'), etag1 ?? "");
    const body1 = (await res1.json()) as { revision: number; events: Array<{ seq: number }> };
    assert.ok(body1.revision > 0);

    // Same ETag -> 304 Not Modified
    const res2 = await app.request("/snapshot", { headers: { "If-None-Match": etag1! } });
    assert.equal(res2.status, 304);

    // Add another task -> rev bumps -> 200 with new ETag + only newer event when sinceRev is passed
    store.push([
      { clientOpId: "t2", op: "upsert", entity: "task", id: "task-2", fields: { title: "Second", status: "open", today: true, createdAt: new Date().toISOString() } },
    ], "app:test");

    const res3 = await app.request(`/snapshot?sinceRev=${body1.revision}`, { headers: { "If-None-Match": etag1! } });
    assert.equal(res3.status, 200);
    assert.notEqual(res3.headers.get("ETag"), etag1);
    const body3 = (await res3.json()) as { events: Array<{ taskId: string }> };
    assert.deepEqual(body3.events.map((e) => e.taskId), ["task-2"]);
  });

  it("groups open todayItems in sidebar Area/Project order like the app Today view", async () => {
    const { store, rpc } = await harness();
    const { buildCompanionSnapshot } = await import("../src/api/companionRest.ts");
    const now = new Date();
    const nowIso = now.toISOString();

    store.push([
      { clientOpId: "a1", op: "upsert", entity: "area", id: "area-first", fields: { title: "Admin", emoji: "🏆", position: 1 } },
      { clientOpId: "a2", op: "upsert", entity: "area", id: "area-second", fields: { title: "Septena", emoji: "☑️", position: 2 } },
      { clientOpId: "p1", op: "upsert", entity: "project", id: "proj-in-first", fields: { title: "Taxes", status: "active", area: "area-first", position: 1 } },
      { clientOpId: "p2", op: "upsert", entity: "project", id: "proj-standalone", fields: { title: "Side", status: "active", position: 2 } },
      // Deliberately insert out of area order
      { clientOpId: "t1", op: "upsert", entity: "task", id: "t-sec", fields: { title: "Septena task", status: "open", today: true, area: "area-second" } },
      { clientOpId: "t2", op: "upsert", entity: "task", id: "t-stand", fields: { title: "Standalone proj task", status: "open", today: true, project: "proj-standalone" } },
      { clientOpId: "t3", op: "upsert", entity: "task", id: "t-proj", fields: { title: "Taxes task", status: "open", today: true, project: "proj-in-first" } },
      { clientOpId: "t4", op: "upsert", entity: "task", id: "t-inbox", fields: { title: "Unfiled inbox", status: "open", today: true } },
      { clientOpId: "t5", op: "upsert", entity: "task", id: "t-first", fields: { title: "Admin direct", status: "open", today: true, area: "area-first" } },
    ], "app:test");

    const [meta, open, done, reviewData, questionData, areas, projects] = await Promise.all([
      rpc.readCompanionMeta(nowIso),
      rpc.readTasks("open", 500),
      rpc.readTasks("done", 200),
      rpc.readReviewTasks(100),
      rpc.readOpenQuestions(100),
      rpc.readAreas(500),
      rpc.readProjects("active", 500),
    ]);

    const snap = buildCompanionSnapshot({
      now,
      timeZone: "UTC",
      includeWeek: false,
      meta,
      openRows: open.rows,
      doneRows: done.rows,
      reviewData,
      questionData,
      areas,
      projects,
    });

    assert.deepEqual(
      snap.todayItems.map((i) => i.id),
      ["t-inbox", "t-first", "t-proj", "t-sec", "t-stand"],
    );
    assert.equal(snap.todayItems[1].areaEmoji, "🏆");
    assert.equal(snap.todayItems[2].areaEmoji, "🏆");
    assert.equal(snap.todayItems[3].areaEmoji, "☑️");
  });

  it("flags an agent task in the Inbox triage band as a proposal, like the app rows", async () => {
    const { store, rpc } = await harness();
    const { buildCompanionSnapshot } = await import("../src/api/companionRest.ts");
    const now = new Date();
    const nowIso = now.toISOString();

    store.push([
      { clientOpId: "a1", op: "upsert", entity: "area", id: "area-a", fields: { title: "Work", position: 1 } },
      { clientOpId: "t1", op: "upsert", entity: "task", id: "t-proposal", fields: { title: "Agent idea", status: "open", today: true, source: "mcp", createdAt: nowIso } },
      { clientOpId: "t2", op: "upsert", entity: "task", id: "t-accepted", fields: { title: "Accepted idea", status: "open", today: true, source: "mcp", acknowledgedAt: nowIso, createdAt: nowIso } },
      { clientOpId: "t3", op: "upsert", entity: "task", id: "t-filed", fields: { title: "Filed agent task", status: "open", today: true, area: "area-a", source: "mcp", createdAt: nowIso } },
      { clientOpId: "t4", op: "upsert", entity: "task", id: "t-mine", fields: { title: "My task", status: "open", today: true, source: "app", createdAt: nowIso } },
    ], "app:test");

    const [meta, open, done, reviewData, questionData, areas, projects] = await Promise.all([
      rpc.readCompanionMeta(nowIso),
      rpc.readTasks("open", 500),
      rpc.readTasks("done", 200),
      rpc.readReviewTasks(100),
      rpc.readOpenQuestions(100),
      rpc.readAreas(500),
      rpc.readProjects("active", 500),
    ]);
    const snap = buildCompanionSnapshot({
      now, timeZone: "UTC", includeWeek: false, meta,
      openRows: open.rows, doneRows: done.rows, reviewData, questionData, areas, projects,
    });

    const proposals = snap.todayItems.filter((i) => i.proposal).map((i) => i.id);
    assert.deepEqual(proposals, ["t-proposal"]);
  });

  it("hides Inbox tasks and proposals from todayItems when companionShowInbox is false while keeping attention intact", async () => {
    const { store, rpc } = await harness();
    const { buildCompanionSnapshot } = await import("../src/api/companionRest.ts");
    const now = new Date();
    const nowIso = now.toISOString();

    store.push([
      { clientOpId: "a1", op: "upsert", entity: "area", id: "area-a", fields: { title: "Work", position: 1 } },
      { clientOpId: "t1", op: "upsert", entity: "task", id: "t-inbox", fields: { title: "Inbox task", status: "open", today: true, source: "app", createdAt: nowIso } },
      { clientOpId: "t2", op: "upsert", entity: "task", id: "t-prop", fields: { title: "Agent proposal", status: "open", today: true, source: "mcp", createdAt: nowIso } },
      { clientOpId: "t3", op: "upsert", entity: "task", id: "t-work", fields: { title: "Work task", status: "open", today: true, area: "area-a", createdAt: nowIso } },
      { clientOpId: "c1", op: "upsert", entity: "convo", id: "t-inbox", fields: { assignee: "claude", endState: "needs_verify", endStateNote: "Check inbox item" } },
      { clientOpId: "s1", op: "upsert", entity: "setting", id: "companionShowInbox", fields: { value: false } },
    ], "app:test");

    const [meta, open, done, reviewData, questionData, areas, projects] = await Promise.all([
      rpc.readCompanionMeta(nowIso),
      rpc.readTasks("open", 500),
      rpc.readTasks("done", 200),
      rpc.readReviewTasks(100),
      rpc.readOpenQuestions(100),
      rpc.readAreas(500),
      rpc.readProjects("active", 500),
    ]);
    const snap = buildCompanionSnapshot({
      now, timeZone: "UTC", includeWeek: false, meta,
      openRows: open.rows, doneRows: done.rows, reviewData, questionData, areas, projects,
    });

    assert.equal(snap.account.showInbox, false);
    assert.equal(snap.summary.openCount, 1);
    assert.deepEqual(snap.todayItems.map((i) => i.id), ["t-work"]);
    assert.equal(snap.attention.length, 1);
    assert.equal(snap.attention[0].taskId, "t-inbox");
  });

  it("exposes dayBlocks only when companionDayRing is enabled and matches today", async () => {
    const { store, rpc } = await harness();
    const { buildCompanionSnapshot } = await import("../src/api/companionRest.ts");
    const now = new Date();
    const nowIso = now.toISOString();
    const today = nowIso.slice(0, 10);

    store.setCompanionDayBlocks(today, [
      { startMin: 540, endMin: 600, color: "#0A84FF" },
      { startMin: 840, endMin: 900, color: "#30D158" },
    ]);

    const readAll = async () => Promise.all([
      rpc.readCompanionMeta(nowIso),
      rpc.readTasks("open", 500),
      rpc.readTasks("done", 200),
      rpc.readReviewTasks(100),
      rpc.readOpenQuestions(100),
      rpc.readAreas(500),
      rpc.readProjects("active", 500),
    ]);

    // Default companionDayRing is false -> omitted
    {
      const [meta, open, done, reviewData, questionData, areas, projects] = await readAll();
      const snap = buildCompanionSnapshot({
        now, timeZone: "UTC", includeWeek: false, meta,
        openRows: open.rows, doneRows: done.rows, reviewData, questionData, areas, projects,
      });
      assert.equal(snap.account.dayRing, false);
      assert.equal(snap.dayBlocks, undefined);
    }

    // Enabled + matching day -> includes stored blocks
    store.push([{ clientOpId: "s-dr", op: "upsert", entity: "setting", id: "companionDayRing", fields: { value: true } }], "app:test");
    {
      const [meta, open, done, reviewData, questionData, areas, projects] = await readAll();
      const snap = buildCompanionSnapshot({
        now, timeZone: "UTC", includeWeek: false, meta,
        openRows: open.rows, doneRows: done.rows, reviewData, questionData, areas, projects,
      });
      assert.equal(snap.account.dayRing, true);
      assert.deepEqual(snap.dayBlocks, [
        { startMin: 540, endMin: 600, color: "#0A84FF" },
        { startMin: 840, endMin: 900, color: "#30D158" },
      ]);
    }

    // Stale day -> empty dayBlocks array
    store.setCompanionDayBlocks("1999-01-01", [{ startMin: 60, endMin: 120, color: "#FF453A" }]);
    {
      const [meta, open, done, reviewData, questionData, areas, projects] = await readAll();
      const snap = buildCompanionSnapshot({
        now, timeZone: "UTC", includeWeek: false, meta,
        openRows: open.rows, doneRows: done.rows, reviewData, questionData, areas, projects,
      });
      assert.deepEqual(snap.dayBlocks, []);
    }
  });
});
