import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

// Level offers (ADR 0098, docs/AGENT_PERMISSIONS_SPEC.md §9): the record earns
// one offer, and only the person's answer moves the level.

const HUMAN = "app:mac-test";
const AGENT = "mcp:Claude";
const FAM = "fam_offers_1";
const NEW = "fam_offers_2";
const DAY_MS = 86_400_000;
const dayAgo = (n: number) => new Date(Date.now() - n * DAY_MS).toISOString().slice(0, 10);
let seq = 0;
const opId = () => `offer_${++seq}`;

type H = Awaited<ReturnType<typeof createTestTaskStore>>;

/// A connection at `level`. The level is not one the person set by hand,
/// which would keep offers up quiet.
async function open(level = "assistant") {
  const h = await createTestTaskStore();
  h.store.recordConnection(FAM, "client-1", "Claude", "tasks:read tasks:write");
  if (level !== "assistant") {
    h.store.setConnectionAccess(FAM, { level });
    h.db.prepare("DELETE FROM agent_level_offers").run();
  }
  return h;
}
const count = (h: H, outcome: string, n: number, back = 0, family = FAM) =>
  h.db.prepare("INSERT INTO agent_outcomes VALUES (?, ?, 'work', '', ?, ?) ON CONFLICT DO UPDATE SET count = count + excluded.count").run(family, dayAgo(back), outcome, n);
const push = (h: H, op: object, actor = HUMAN, family: string | null = null) =>
  h.store.push([{ clientOpId: opId(), ...op }] as never, actor, null, family).result.results[0];
/// One agent change, which makes the store look at the record again.
const work = (h: H, id = `t${++seq}`) => push(h, { op: "upsert", entity: "task", id, fields: { title: "A", status: "open" } }, AGENT, FAM);
const offers = (h: H) => h.store.pull(0, 500, true, true, true, true, true, true, false, true).levelOffers!;
const level = (h: H, family = FAM) => h.store.connectionAccess(family)!.level;
/// Moves every offer time `days` into the past.
const age = (h: H, days: number) => h.db.prepare(
  "UPDATE agent_level_offers SET offeredAt = MAX(0, offeredAt - ?), answeredAt = MAX(0, answeredAt - ?), setAt = MAX(0, setAt - ?)",
).run(days * DAY_MS, days * DAY_MS, days * DAY_MS);
const pause = (h: H, value: boolean) => push(h, { op: "upsert", entity: "setting", id: "agentsPaused", fields: { value } });

describe("level offers: the bar", () => {
  it("offers one step up at 20 changes, and not at 19", async () => {
    const h = await open();
    count(h, "changed", 18);
    work(h);
    assert.deepEqual(offers(h), []);
    const rev = h.store.head();
    work(h);
    const [offer] = offers(h);
    assert.deepEqual({ ...offer, id: "", at: "" }, {
      id: "", connection: FAM, agent: "Claude", direction: "up", from: "assistant", to: "full", count: 20, days: 30, at: "",
    });
    assert.equal(level(h), "assistant");
    assert.ok(h.store.head() > rev + 1, "the offer moves the rev, so other devices pull");
    // More work keeps the same offer.
    work(h);
    assert.deepEqual(offers(h), [offer]);
  });

  for (const outcome of ["undone", "sent_back", "held_dismissed"]) {
    it(`blocks an offer up for more than 30 days after ${outcome}`, async () => {
      const h = await open();
      count(h, "changed", 25);
      count(h, outcome, 1, 30);
      work(h);
      assert.deepEqual(offers(h), []);
      h.db.prepare("UPDATE agent_outcomes SET day = ? WHERE outcome = ?").run(dayAgo(31), outcome);
      work(h);
      assert.equal(offers(h).length, 1);
    });
  }

  it("leaves out changes older than 30 days", async () => {
    const h = await open();
    count(h, "changed", 25, 30);
    work(h);
    assert.deepEqual(offers(h), []);
  });

  it("waits while a held change is not applied", async () => {
    const h = await open();
    push(h, { op: "upsert", entity: "task", id: "mine", fields: { title: "Mine", status: "open" } });
    count(h, "changed", 25);
    assert.equal(push(h, { op: "upsert", entity: "task", id: "mine", fields: { status: "done" } }, AGENT, FAM).status, "held");
    assert.deepEqual(offers(h), []);
    push(h, { op: "appendTurn", taskId: "mine", turn: { role: "user", step: "decide", chosen: "Apply", inReplyTo: 1, ts: new Date().toISOString() } });
    assert.equal(offers(h).length, 1);
  });

  it("offers one step down at 3 undos in 7 days, before any step up", async () => {
    const h = await open("full");
    count(h, "changed", 25);
    count(h, "undone", 3, 7);
    work(h);
    assert.deepEqual(offers(h), []);
    h.db.prepare("UPDATE agent_outcomes SET day = ? WHERE outcome = 'undone'").run(dayAgo(6));
    work(h);
    const [offer] = offers(h);
    assert.deepEqual([offer.direction, offer.from, offer.to, offer.count, offer.days], ["down", "full", "assistant", 3, 7]);
    assert.equal(level(h), "full");
  });

  it("reads a real undo from Activity", async () => {
    const h = await open("full");
    for (const id of ["a", "b", "c"]) {
      work(h, id);
      const c = h.store.connectionActivity(FAM, 10).find((x) => x.kind === "change" && x.id === id);
      assert.ok(c && c.kind === "change");
      assert.equal(h.store.undoAgentChange(FAM, c.rev, HUMAN).status, "undone");
    }
    assert.equal(offers(h)[0].direction, "down");
  });

  it("offers nothing past the ends of the ladder, for Custom, or for a read-only pairing", async () => {
    const full = await open("full");
    count(full, "changed", 25);
    work(full);
    assert.deepEqual(offers(full), []);
    const low = await open("observer");
    count(low, "undone", 5);
    low.store.renameConnection(FAM, "Low");
    assert.deepEqual(offers(low), []);
    const custom = await open();
    custom.store.setConnectionAccess(FAM, { states: { delete: "allow" } });
    custom.db.prepare("DELETE FROM agent_level_offers").run();
    count(custom, "changed", 25);
    count(custom, "undone", 5);
    work(custom);
    assert.deepEqual(offers(custom), []);
    const reader = await open();
    reader.db.prepare("UPDATE connections SET scope = 'tasks:read'").run();
    count(reader, "changed", 25);
    reader.store.renameConnection(FAM, "Reader");
    assert.deepEqual(offers(reader), []);
  });
});

describe("level offers: the answer", () => {
  const up = async () => {
    const h = await open();
    count(h, "changed", 25);
    work(h);
    return { h, offer: offers(h)[0] };
  };

  it("moves one level on Allow, once, and keeps the lists", async () => {
    const h = await open("suggester");
    push(h, { op: "upsert", entity: "area", id: "a1", fields: { title: "Home" } });
    h.store.setConnectionAccess(FAM, { areas: ["a1"] });
    count(h, "changed", 25);
    h.store.renameConnection(FAM, "Scoped");
    const [offer] = offers(h);
    assert.deepEqual(h.store.answerLevelOffer(FAM, offer.id, "allow"), { status: "ok", level: "assistant" });
    assert.deepEqual(h.store.answerLevelOffer(FAM, offer.id, "allow"), { status: "ok", level: "assistant" });
    assert.equal(level(h), "assistant");
    assert.deepEqual(h.store.connectionAccess(FAM)!.areas, ["a1"]);
    assert.deepEqual(offers(h), []);
    // Quiet for 30 days, then the next step.
    age(h, 29);
    work(h);
    count(h, "changed", 25);
    h.store.renameConnection(FAM, "Scoped 2");
    assert.deepEqual(offers(h), []);
    age(h, 1);
    h.store.renameConnection(FAM, "Scoped 3");
    assert.equal(offers(h)[0].to, "full");
  });

  it("lowers on Allow of an offer down", async () => {
    const h = await open("full");
    count(h, "undone", 3);
    work(h);
    assert.deepEqual(h.store.answerLevelOffer(FAM, offers(h)[0].id, "allow"), { status: "ok", level: "assistant" });
    assert.equal(level(h), "assistant");
  });

  it("hides for 30 days on Not now and leaves the level", async () => {
    const { h, offer } = await up();
    assert.deepEqual(h.store.answerLevelOffer(FAM, offer.id, "not_now"), { status: "ok", level: "assistant" });
    assert.deepEqual(h.store.answerLevelOffer(FAM, offer.id, "not_now"), { status: "ok", level: "assistant" });
    assert.deepEqual(h.store.answerLevelOffer(FAM, offer.id, "allow"), { status: "expired" });
    age(h, 29);
    work(h);
    assert.deepEqual(offers(h), []);
    age(h, 1);
    work(h);
    assert.notEqual(offers(h)[0].id, offer.id);
  });

  it("refuses Allow once the record fails, the level moved, or the offer is unknown", async () => {
    const { h, offer } = await up();
    count(h, "undone", 1);
    assert.deepEqual(h.store.answerLevelOffer(FAM, offer.id, "allow"), { status: "expired" });
    assert.equal(level(h), "assistant");
    assert.deepEqual(offers(h), []);
    assert.deepEqual(h.store.answerLevelOffer(FAM, crypto.randomUUID(), "allow"), { status: "expired" });
    assert.deepEqual(h.store.answerLevelOffer("fam_other", offer.id, "allow"), { status: "not_found" });
    const second = await up();
    second.h.store.setConnectionAccess(FAM, { level: "suggester" });
    assert.deepEqual(offers(second.h), []);
    assert.deepEqual(second.h.store.answerLevelOffer(FAM, second.offer.id, "allow"), { status: "expired" });
    assert.equal(level(second.h), "suggester");
    // A level set by hand is not raised for 30 days.
    work(second.h);
    assert.deepEqual(offers(second.h), []);
  });

  it("gives way to Pause all agents", async () => {
    const { h, offer } = await up();
    pause(h, true);
    assert.deepEqual(offers(h), []);
    assert.deepEqual(h.store.answerLevelOffer(FAM, offer.id, "allow"), { status: "paused" });
    assert.equal(level(h), "assistant");
    pause(h, false);
    assert.deepEqual(offers(h), [offer]);
  });

  it("follows a rename and keeps a stopped task stopped", async () => {
    const { h, offer } = await up();
    push(h, { op: "upsert", entity: "task", id: "stop", fields: { title: "Stop", status: "open" } });
    push(h, { op: "upsert", entity: "convo", id: "stop", fields: { stoppedAt: new Date().toISOString() } });
    h.store.renameConnection(FAM, "Desk Claude");
    assert.equal(offers(h)[0].agent, "Desk Claude");
    h.store.answerLevelOffer(FAM, offer.id, "allow");
    assert.ok(h.db.prepare("SELECT stoppedAt FROM convos WHERE id = 'stop'").get()!.stoppedAt);
  });
});

describe("level offers: who sees them, and how long they live", () => {
  const up = async () => {
    const h = await open();
    count(h, "changed", 25);
    work(h);
    return h;
  };

  it("sends them only to an app that asks, and never to an agent", async () => {
    const h = await up();
    assert.equal(offers(h).length, 1);
    const old = h.store.pull(0, 500, true, true, true, true, true, true, true);
    assert.ok(!("levelOffers" in old));
    const own = offers(h)[0];
    // Nothing an agent reads holds it: Review and its count, the events and
    // the change log.
    const seen = JSON.stringify([
      h.store.readReviewTasks(500), h.store.readDecisions(500), h.store.agentEvents(0, 500), h.store.connectionAccess(FAM),
      h.store.connectionActivity(FAM, 200), old, h.db.prepare("SELECT * FROM changes").all(),
    ]);
    assert.ok(!seen.includes(own.id));
    assert.equal(h.store.readDecisions(500).total, 0);
  });

  it("goes with the connection, and with the account", async () => {
    const h = await up();
    assert.equal(h.store.endAgent(FAM), true);
    assert.deepEqual(offers(h), []);
    assert.deepEqual(h.db.prepare("SELECT * FROM agent_level_offers").all(), []);
    const gone = await up();
    await gone.store.deleteAccount();
    assert.deepEqual(gone.db.prepare("SELECT * FROM agent_level_offers").all(), []);
  });

  it("starts an empty record when a client pairs again, and keeps the quiet days", async () => {
    const h = await up();
    assert.equal(offers(h).length, 1);
    h.store.recordConnection(NEW, "client-1", "Claude", "tasks:read tasks:write");
    h.store.inheritAccess(NEW, [FAM]);
    h.store.inheritAccess(NEW, [FAM]);
    h.store.endAgent(FAM);
    age(h, 31);
    h.store.renameConnection(NEW, "Again");
    assert.deepEqual(offers(h), [], "the old connection's changes do not count");
    count(h, "changed", 19, 0, NEW);
    h.store.renameConnection(NEW, "Again 2");
    assert.deepEqual(offers(h), []);
    count(h, "changed", 1, 0, NEW);
    h.store.renameConnection(NEW, "Again 3");
    assert.equal(offers(h)[0].count, 20);
  });

  it("moves the count of an open offer once a day only", async () => {
    const h = await up();
    work(h);
    assert.equal(offers(h)[0].count, 26);
    await h.store.alarm();
    assert.equal(offers(h)[0].count, 27);
  });
});
