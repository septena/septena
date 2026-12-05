import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

// Settings > Devices: every place the account is signed
// in (GET /v1/access) and signing one out.

const DAY = 86_400_000;

async function freshStore() {
  return (await createTestTaskStore()).store;
}

describe("access summary", () => {
  it("lists devices with a live session and marks the caller", async () => {
    const store = await freshStore();
    store.createSession("h-phone", Date.now() + DAY, "sid-phone");
    store.createSession("h-mac", Date.now() + DAY, "sid-mac");
    store.deviceAccess("sid-phone", "ios", null);
    store.deviceAccess("sid-mac", "macos", null);
    const s = store.accessSummary("sid-mac", null);
    assert.equal(s.devices.length, 2);
    assert.deepEqual(s.devices.find((d) => d.sid === "sid-mac")?.current, true);
    assert.deepEqual(s.devices.find((d) => d.sid === "sid-phone")?.current, false);
    assert.equal(s.devices.find((d) => d.sid === "sid-phone")?.client, "ios");
  });

  it("shows companion devices as syncing without claiming a sync slot or turning full apps into companions", async () => {
    const store = await freshStore();
    const now = Date.now();
    store.createSession("h-phone", now + DAY, "sid-phone");
    store.createSession("h-orb", now + DAY, "sid-orb");
    store.deviceAccess("sid-phone", "septask-ios", 1, now);
    store.touchCompanionDevice("sid-orb", "Septena Orb", now + 100);
    // A full app hitting a companion route preserves companion = false.
    store.touchCompanionDevice("sid-phone", "septask-ios", now + 200);

    const s = store.accessSummary("sid-phone", 1, now + 300);
    const phone = s.devices.find((d) => d.sid === "sid-phone");
    const orb = s.devices.find((d) => d.sid === "sid-orb");
    assert.equal(phone?.companion, false);
    assert.equal(phone?.syncing, true);
    assert.equal(orb?.companion, true);
    assert.equal(orb?.syncing, true);
  });

  it("lists connections newest first and drops expired ones", async () => {
    const store = await freshStore();
    const now = Date.now();
    store.recordConnection("fam-old", "c1", "Claude", "tasks:read", now - 31 * DAY);
    store.recordConnection("fam-claude", "c2", "Claude", "tasks:read tasks:write", now - DAY);
    store.recordConnection("fam-gpt", "c3", "ChatGPT", "tasks:read tasks:write", now);
    const s = store.accessSummary(null, null, now);
    assert.deepEqual(s.connections.map((c) => c.id), ["fam-gpt", "fam-claude"]);
    assert.equal(s.connections[0].clientName, "ChatGPT");
  });

  it("keeps createdAt and moves lastUsed on rotation", async () => {
    const store = await freshStore();
    store.recordConnection("fam", "c", "Claude", "tasks:read", 1_000);
    store.recordConnection("fam", "c", "Claude", "tasks:read tasks:write", 5_000);
    const [c] = store.accessSummary(null, null, 6_000).connections;
    assert.equal(c.createdAt, 1_000);
    assert.equal(c.lastUsed, 5_000);
    assert.equal(c.scope, "tasks:read tasks:write");
  });
});

describe("signing out", () => {
  it("revokes every refresh token of one device and hides it", async () => {
    const store = await freshStore();
    store.createSession("h-a", Date.now() + DAY, "sid-a");
    store.createSession("h-b", Date.now() + DAY, "sid-b");
    store.deviceAccess("sid-a", "ios", null);
    store.deviceAccess("sid-b", "android", null);
    assert.deepEqual(store.revokeDevice("sid-b"), ["h-b"]);
    assert.equal(store.renewSession("h-b", "h-b2", Date.now() + DAY, "sid-b").ok, false, "the refresh token is dead");
    assert.equal(store.authorizeSession("sid-b", null), null, "and so is its access token");
    assert.deepEqual(store.accessSummary("sid-a", null).devices.map((d) => d.sid), ["sid-a"]);
    assert.deepEqual(store.revokeDevice("sid-unknown"), []);
  });

  it("forgets a connection once", async () => {
    const store = await freshStore();
    store.recordConnection("fam", "c", "Claude", "tasks:read");
    assert.equal(store.forgetConnection("fam"), true);
    assert.equal(store.forgetConnection("fam"), false);
    assert.equal(store.accessSummary(null, null).connections.length, 0);
  });
});

// #1119: a widget session sits under the device that minted it, and ends
// with it.
describe("widget sessions under their device", () => {
  async function phoneWithWidgets(kind: "widgets" | null, widgetClient: string) {
    const store = await freshStore();
    const now = Date.now();
    store.createSession("h-phone", now + DAY, "sid-phone");
    store.createSession("h-mac", now + DAY, "sid-mac");
    store.createSession("h-widgets", now + DAY, "sid-widgets", null, { parentSid: "sid-phone", kind });
    store.deviceAccess("sid-phone", "septask-ios", null, now);
    store.deviceAccess("sid-mac", "septask-mac", null, now);
    store.touchCompanionDevice("sid-widgets", widgetClient, now + 100);
    return { store, now };
  }

  it("records the parent at mint and lists the widgets under it", async () => {
    const { store, now } = await phoneWithWidgets("widgets", "septask-ios-widgets");
    const s = store.accessSummary("sid-mac", null, now + 200);
    assert.deepEqual(s.devices.map((d) => d.sid).sort(), ["sid-mac", "sid-phone"], "no row of its own");
    const phone = s.devices.find((d) => d.sid === "sid-phone");
    assert.deepEqual(phone?.widgets.map((w) => w.sid), ["sid-widgets"]);
    assert.equal(phone?.widgets[0].client, "septask-ios-widgets");
    assert.deepEqual(s.devices.find((d) => d.sid === "sid-mac")?.widgets, []);
  });

  it("nests a widget client from before the kind field by its client name", async () => {
    const { store, now } = await phoneWithWidgets(null, "septask-ios-widgets");
    const s = store.accessSummary("sid-mac", null, now + 200);
    assert.deepEqual(s.devices.find((d) => d.sid === "sid-phone")?.widgets.map((w) => w.sid), ["sid-widgets"]);
  });

  it("keeps a watch minted by the phone as its own row", async () => {
    const { store, now } = await phoneWithWidgets(null, "septask-watch");
    const s = store.accessSummary("sid-mac", null, now + 200);
    assert.ok(s.devices.some((d) => d.sid === "sid-widgets"));
    assert.deepEqual(s.devices.find((d) => d.sid === "sid-phone")?.widgets, []);
  });

  it("ending the parent ends its widget sessions", async () => {
    const { store, now } = await phoneWithWidgets("widgets", "septask-ios-widgets");
    const hashes = store.revokeDevice("sid-phone");
    assert.deepEqual(hashes.sort(), ["h-phone", "h-widgets"]);
    assert.equal(store.authorizeSession("sid-widgets", "h-widgets"), null, "the widget token is dead");
    assert.equal(store.renewSession("h-widgets", "h-widgets2", now + DAY, "sid-widgets").ok, false);
    assert.deepEqual(store.accessSummary("sid-mac", null, now + 300).devices.map((d) => d.sid), ["sid-mac"]);
  });

  it("a sign-out with the parent's refresh token ends its widget sessions too", async () => {
    const { store } = await phoneWithWidgets("widgets", "septask-ios-widgets");
    store.revokeSession("h-phone", "sid-phone");
    assert.equal(store.authorizeSession("sid-widgets", "h-widgets"), null);
  });

  it("signs out the widgets alone and keeps the device", async () => {
    const { store, now } = await phoneWithWidgets("widgets", "septask-ios-widgets");
    assert.deepEqual(store.revokeDevice("sid-widgets"), ["h-widgets"]);
    assert.notEqual(store.authorizeSession("sid-phone", "h-phone"), null, "the phone stays signed in");
    const phone = store.accessSummary("sid-mac", null, now + 300).devices.find((d) => d.sid === "sid-phone");
    assert.deepEqual(phone?.widgets, []);
  });

  it("does not end a watch session when the phone signs out", async () => {
    const { store } = await phoneWithWidgets(null, "septask-watch");
    store.revokeDevice("sid-phone");
    assert.notEqual(store.authorizeSession("sid-widgets", "h-widgets"), null);
  });
});
