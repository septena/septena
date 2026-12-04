import assert from "node:assert/strict";
import test from "node:test";
import {
  LOCAL_MODE_KEY,
  localMoment,
  localMomentForSettingsPage,
  phaseWithoutSession,
  readLocalMode,
  writeLocalMode,
} from "../src/lib/localMode.ts";
import { decideAccountSwitch } from "../src/lib/sync/accountSwitch.ts";
import type { OutboxOp, TaskRow } from "../src/lib/types.ts";

// ADR 0077: local mode, the start without an account.

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    map,
  };
}

test("the local-mode flag round-trips and clears", () => {
  const storage = memoryStorage();
  assert.equal(readLocalMode(storage), false);
  writeLocalMode(true, storage);
  assert.equal(storage.map.get(LOCAL_MODE_KEY), "1");
  assert.equal(readLocalMode(storage), true);
  writeLocalMode(false, storage);
  assert.equal(readLocalMode(storage), false);
  assert.equal(readLocalMode(null), false, "blocked storage reads as no local mode");
});

test("with no session, a stored account wins over local mode", () => {
  assert.equal(phaseWithoutSession({ diskUserId: "u1", online: true, localMode: true }), "signed_out");
  assert.equal(phaseWithoutSession({ diskUserId: "u1", online: false, localMode: true }), "signed_in");
  assert.equal(phaseWithoutSession({ diskUserId: null, online: true, localMode: true }), "local");
  assert.equal(phaseWithoutSession({ diskUserId: null, online: false, localMode: true }), "local");
  assert.equal(phaseWithoutSession({ diskUserId: null, online: true, localMode: false }), "signed_out");
});

test("signing in from local mode keeps the local tasks and the queued changes", () => {
  const task = { id: "t", title: "Local task", status: "open" } as TaskRow;
  const op = { clientOpId: "op1" } as unknown as OutboxOp;
  // Local mode stores no account id, so any account keeps the rows and receives the outbox.
  assert.deepEqual(decideAccountSwitch({ userId: null, tasks: [task], outbox: [op] }, "u_new"), { kind: "keep" });
});

test("every local moment has registry copy and names no plan", () => {
  for (const id of ["local_agent", "local_device", "local_share"] as const) {
    const m = localMoment(id);
    assert.ok(m, id);
    assert.ok(m.title.length > 0 && m.detail.length > 0, id);
    assert.equal((m as { plan?: string }).plan, undefined, id);
  }
  assert.equal(localMomentForSettingsPage("agents"), "local_agent");
  assert.equal(localMomentForSettingsPage("devices_access"), "local_device");
  assert.equal(localMomentForSettingsPage("account"), null);
});
