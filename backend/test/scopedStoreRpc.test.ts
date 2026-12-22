import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { installWorkerTestHooks } from "./taskStoreHarness.ts";
import type { StoreRpc } from "../src/shadow/writes.ts";

installWorkerTestHooks();

const { scopeStore } = await import("../src/shadow/scopedStore.ts");
const { runWriteTool } = await import("../src/shadow/writes.ts");

function strictRpcStub() {
  const stub = {
    async readAreas() {
      if (this !== stub) throw new TypeError("Proxy could not be serialized because it is not a valid RPC receiver type.");
      return [{ id: "a1", title: "Work" }];
    },
    async readTask() {
      if (this !== stub) throw new TypeError("Proxy could not be serialized because it is not a valid RPC receiver type.");
      return null;
    },
    async readOrderTop() {
      if (this !== stub) throw new TypeError("Proxy could not be serialized because it is not a valid RPC receiver type.");
      return 0;
    },
    async push(ops: Array<{ clientOpId: string }>) {
      if (this !== stub) throw new TypeError("Proxy could not be serialized because it is not a valid RPC receiver type.");
      return { result: { appliedThrough: 1, results: ops.map((op) => ({ clientOpId: op.clientOpId, status: "applied", rev: 1 })) }, purgedAttachmentIds: [] };
    },
  };
  return stub as unknown as StoreRpc;
}

describe("scopedStore + runWriteTool RPC receiver", () => {
  it("keeps the underlying DurableObjectStub as `this` for unscoped agents", async () => {
    const scoped = scopeStore(strictRpcStub(), "fam-1", null);
    const res = await runWriteTool({ store: scoped, timeZone: "UTC" }, "tasks_create", { title: "Ship fix", area: "a1" }) as { id: string; title: string };
    assert.equal(res.title, "Ship fix");
    assert.ok(res.id);
  });

  it("keeps the underlying DurableObjectStub as `this` for area-scoped agents", async () => {
    const scoped = scopeStore(strictRpcStub(), "fam-1", ["a1"]);
    const res = await runWriteTool({ store: scoped, timeZone: "UTC" }, "tasks_create", { title: "Scoped fix", area: "a1" }) as { id: string; title: string };
    assert.equal(res.title, "Scoped fix");
    assert.ok(res.id);
  });
});
