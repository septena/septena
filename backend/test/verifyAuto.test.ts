import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

const HUMAN_ACTOR = "app:mac-test";
const AGENT_ACTOR = "mcp:claude";
const VERIFIER_ACTOR = "mcp:verifier-agent";

let seq = 0;
const opId = (prefix = "va") => `${prefix}_${++seq}_${Date.now()}`;

const VALID_RECEIPT = {
  producer: "author-agent",
  verifier: "verifier-agent",
  check: "pnpm test && pnpm run typecheck",
  evidence: "148 passed, 0 failed (exit 0)",
  rollback: "git revert abc1234",
};

describe("verify:auto and independent verification receipts (#1842)", () => {
  it("closes a verify:auto task with an independent receipt, keeps it out of Review, logs a turn and decision history", async () => {
    const { store } = await createTestTaskStore();
    const { runWriteTool } = await import("../src/shadow/writes.ts");

    store.push([
      {
        clientOpId: opId("create"),
        op: "upsert",
        entity: "task",
        id: "task-auto-1",
        fields: { title: "Update schema docs", status: "open", verificationMode: "auto" },
      },
      {
        clientOpId: opId("assign"),
        op: "upsert",
        entity: "convo",
        id: "task-auto-1",
        fields: { assignee: "claude" },
      },
    ], HUMAN_ACTOR);

    const claim = store.claim("task-auto-1", "author-agent@1", 30 * 60_000, AGENT_ACTOR, "working");
    assert.equal(claim.ok, true);

    const out = await runWriteTool(
      { store: store as never, timeZone: "UTC", actor: VERIFIER_ACTOR },
      "tasks_verify_receipt",
      { taskId: "task-auto-1", ...VALID_RECEIPT },
    ) as {
      id: string; status: string; endState: string; completedAt: string; seq: number;
      receipt: typeof VALID_RECEIPT & { verifiedAt: string };
    };

    assert.equal(out.id, "task-auto-1");
    assert.equal(out.status, "done");
    assert.equal(out.endState, "agent_verified_done");
    assert.ok(out.completedAt);
    assert.equal(out.receipt.producer, "author-agent");
    assert.equal(out.receipt.verifier, "verifier-agent");
    assert.equal(out.receipt.check, VALID_RECEIPT.check);
    assert.equal(out.receipt.evidence, VALID_RECEIPT.evidence);
    assert.equal(out.receipt.rollback, VALID_RECEIPT.rollback);
    assert.ok(out.receipt.verifiedAt);

    // Task is done, convo is agent_verified_done, claim is released, receipt stored.
    const row = store.readTask("task-auto-1");
    assert.equal(row?.task.status, "done");
    assert.equal(row?.convo?.endState, "agent_verified_done");
    assert.equal(row?.convo?.claimedBy, null);
    assert.deepEqual(row?.convo?.verificationReceipt, out.receipt);

    // Does NOT appear in human Review or Decisions queue.
    assert.equal(store.readReviewTasks(50).total, 0);
    assert.equal(store.readDecisions(50).total, 0);

    // Structured receipt turn appended to conversation thread.
    assert.equal(row?.turns.length, 1);
    const turnNote = String(row?.turns[0]?.note ?? "");
    assert.ok(turnNote.includes("author-agent"));
    assert.ok(turnNote.includes("verifier-agent"));
    assert.ok(turnNote.includes(VALID_RECEIPT.check));
    assert.ok(turnNote.includes(VALID_RECEIPT.evidence));
    assert.ok(turnNote.includes(VALID_RECEIPT.rollback));

    // Appears in decision history as auto_verified with reopenable=true.
    const history = store.decisionHistory(null, 50) as Array<Record<string, unknown>>;
    assert.equal(history.length, 1);
    assert.equal(history[0].id, "task-auto-1");
    assert.equal(history[0].kind, "auto_verified");
    assert.equal(history[0].reopenable, true);
    assert.equal(history[0].reopened, false);
    assert.deepEqual(history[0].receipt, out.receipt);
  });

  it("inherits verificationMode from project and lets task override project", async () => {
    const { store } = await createTestTaskStore();
    const { runWriteTool } = await import("../src/shadow/writes.ts");
    const { Refusal } = await import("../src/errors.ts");

    store.push([
      {
        clientOpId: opId("proj"),
        op: "upsert",
        entity: "project",
        id: "proj-auto",
        fields: { title: "Factory Sweeps", status: "active", verificationMode: "auto" },
      },
      {
        clientOpId: opId("t-inherit"),
        op: "upsert",
        entity: "task",
        id: "task-inherit",
        fields: { title: "Inherited auto task", status: "open", project: "proj-auto" },
      },
      {
        clientOpId: opId("t-override"),
        op: "upsert",
        entity: "task",
        id: "task-override-human",
        fields: { title: "Override to human", status: "open", project: "proj-auto", verificationMode: "human" },
      },
    ], HUMAN_ACTOR);

    assert.equal(store.effectiveVerificationMode("task-inherit"), "auto");
    assert.equal(store.effectiveVerificationMode("task-override-human"), "human");

    // Inherited verify:auto task closes cleanly.
    const ok = await runWriteTool(
      { store: store as never, timeZone: "UTC", actor: VERIFIER_ACTOR },
      "tasks_verify_receipt",
      { taskId: "task-inherit", ...VALID_RECEIPT },
    ) as { status: string; endState: string };
    assert.equal(ok.status, "done");
    assert.equal(ok.endState, "agent_verified_done");

    // Explicit human override on task rejects auto-verification.
    await assert.rejects(
      () => runWriteTool(
        { store: store as never, timeZone: "UTC", actor: VERIFIER_ACTOR },
        "tasks_verify_receipt",
        { taskId: "task-override-human", ...VALID_RECEIPT },
      ),
      (err: unknown) => err instanceof Refusal && err.code === "verification_requires_human",
    );
    assert.equal(store.readTask("task-override-human")?.task.status, "open");
  });

  it("refuses self-verification (verifier === producer, case-insensitive and trimmed)", async () => {
    const { store } = await createTestTaskStore();
    const { runWriteTool } = await import("../src/shadow/writes.ts");
    const { Refusal } = await import("../src/errors.ts");

    store.push([
      {
        clientOpId: opId("create"),
        op: "upsert",
        entity: "task",
        id: "task-self",
        fields: { title: "Unit test fix", status: "open", verificationMode: "auto" },
      },
    ], HUMAN_ACTOR);

    for (const [producer, verifier] of [
      ["claude-worker", "claude-worker"],
      ["  Claude-Worker ", "claude-worker"],
    ]) {
      await assert.rejects(
        () => runWriteTool(
          { store: store as never, timeZone: "UTC", actor: AGENT_ACTOR },
          "tasks_verify_receipt",
          { taskId: "task-self", ...VALID_RECEIPT, producer, verifier },
        ),
        (err: unknown) => err instanceof Refusal && err.code === "self_verification",
      );
    }

    const after = store.readTask("task-self");
    assert.equal(after?.task.status, "open");
    assert.equal(after?.turns.length, 0);
  });

  it("refuses empty or whitespace-only evidence", async () => {
    const { store } = await createTestTaskStore();
    const { runWriteTool } = await import("../src/shadow/writes.ts");
    const { Refusal } = await import("../src/errors.ts");

    store.push([
      {
        clientOpId: opId("create"),
        op: "upsert",
        entity: "task",
        id: "task-empty-ev",
        fields: { title: "Check lint", status: "open", verificationMode: "auto" },
      },
    ], HUMAN_ACTOR);

    for (const evidence of ["", "   \n\t "]) {
      await assert.rejects(
        () => runWriteTool(
          { store: store as never, timeZone: "UTC", actor: VERIFIER_ACTOR },
          "tasks_verify_receipt",
          { taskId: "task-empty-ev", ...VALID_RECEIPT, evidence },
        ),
        (err: unknown) => err instanceof Refusal && err.code === "evidence_required",
      );
    }

    assert.equal(store.readTask("task-empty-ev")?.task.status, "open");
  });

  it("keeps human_accepts unchanged for verify:human tasks and blocks agent escalation to verify:auto", async () => {
    const { store } = await createTestTaskStore();
    const { runWriteTool } = await import("../src/shadow/writes.ts");
    const { Refusal } = await import("../src/errors.ts");

    store.push([
      {
        clientOpId: opId("create-h"),
        op: "upsert",
        entity: "task",
        id: "task-human",
        fields: { title: "Pricing change", status: "open" },
      },
      {
        clientOpId: opId("convo-h"),
        op: "upsert",
        entity: "convo",
        id: "task-human",
        fields: { assignee: "claude" },
      },
      {
        clientOpId: opId("create-a"),
        op: "upsert",
        entity: "task",
        id: "task-auto-guard",
        fields: { title: "Auto guard", status: "open", verificationMode: "auto" },
      },
      {
        clientOpId: opId("convo-a"),
        op: "upsert",
        entity: "convo",
        id: "task-auto-guard",
        fields: { assignee: "claude" },
      },
    ], HUMAN_ACTOR);

    // verify:human task refuses tasks_verify_receipt
    await assert.rejects(
      () => runWriteTool(
        { store: store as never, timeZone: "UTC", actor: VERIFIER_ACTOR },
        "tasks_verify_receipt",
        { taskId: "task-human", ...VALID_RECEIPT },
      ),
      (err: unknown) => err instanceof Refusal && err.code === "verification_requires_human",
    );

    // verify:human task still enforces human_accepts on tasks_complete
    const comp = await runWriteTool(
      { store: store as never, timeZone: "UTC", actor: AGENT_ACTOR },
      "tasks_complete",
      { id: "task-human" },
    ) as { completed: boolean; reason: string };
    assert.equal(comp.completed, false);
    assert.equal(comp.reason, "human_accepts");

    // Agent cannot escalate task-human to verificationMode="auto"
    const esc = store.push([
      {
        clientOpId: opId("esc"),
        op: "upsert",
        entity: "task",
        id: "task-human",
        fields: { verificationMode: "auto" },
      },
    ], AGENT_ACTOR);
    assert.equal(esc.result.results[0].status, "rejected");
    assert.equal(esc.result.results[0].reason, "human_only:verificationMode");

    // Direct tasks_set_endstate(agent_verified_done) is also refused (must use tasks_verify_receipt)
    await assert.rejects(
      () => runWriteTool(
        { store: store as never, timeZone: "UTC", actor: AGENT_ACTOR },
        "tasks_set_endstate",
        { id: "task-auto-guard", endState: "agent_verified_done", note: "forged" },
      ),
      (err: unknown) => err instanceof Refusal && err.code === "human_ends",
    );

    // Even on verify:auto, plain tasks_complete by an agent is still refused as human_accepts
    const autoComp = await runWriteTool(
      { store: store as never, timeZone: "UTC", actor: AGENT_ACTOR },
      "tasks_complete",
      { id: "task-auto-guard" },
    ) as { completed: boolean; reason: string };
    assert.equal(autoComp.completed, false);
    assert.equal(autoComp.reason, "human_accepts");
  });

  it("allows human reopen within 7 days and refuses after 7 days", async () => {
    const { store, db } = await createTestTaskStore();
    const { runWriteTool, reopenTask } = await import("../src/shadow/writes.ts");
    const { Refusal } = await import("../src/errors.ts");

    store.push([
      {
        clientOpId: opId("create-fresh"),
        op: "upsert",
        entity: "task",
        id: "task-reopen-ok",
        fields: { title: "Reopenable auto task", status: "open", verificationMode: "auto" },
      },
      {
        clientOpId: opId("create-old"),
        op: "upsert",
        entity: "task",
        id: "task-reopen-expired",
        fields: { title: "Old auto task", status: "open", verificationMode: "auto" },
      },
    ], HUMAN_ACTOR);

    await runWriteTool(
      { store: store as never, timeZone: "UTC", actor: VERIFIER_ACTOR },
      "tasks_verify_receipt",
      { taskId: "task-reopen-ok", ...VALID_RECEIPT },
    );
    await runWriteTool(
      { store: store as never, timeZone: "UTC", actor: VERIFIER_ACTOR },
      "tasks_verify_receipt",
      { taskId: "task-reopen-expired", ...VALID_RECEIPT },
    );

    // Reopen within 7 days succeeds and resets task + convo to open.
    const reopened = await reopenTask(
      { store: store as never, timeZone: "UTC", actor: HUMAN_ACTOR },
      "task-reopen-ok",
    );
    assert.equal(reopened.status, "open");
    assert.equal(reopened.completedAt, null);
    assert.equal(reopened.endState, "open");
    assert.equal(store.readTask("task-reopen-ok")?.task.status, "open");
    assert.equal(store.readTask("task-reopen-ok")?.convo?.endState, "open");

    // Decision history marks task-reopen-ok as reopened and no longer reopenable.
    const histAfterReopen = store.decisionHistory(null, 50) as Array<Record<string, unknown>>;
    const okRow = histAfterReopen.find((r) => r.id === "task-reopen-ok");
    assert.equal(okRow?.reopened, true);
    assert.equal(okRow?.reopenable, false);

    // Backdate task-reopen-expired's receipt verifiedAt by 8 days to test window expiry.
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    const expiredReceipt = { ...VALID_RECEIPT, verifiedAt: eightDaysAgo };
    db.prepare("UPDATE convos SET verificationReceipt = ?, endStateAt = ? WHERE id = ?")
      .run(JSON.stringify(expiredReceipt), eightDaysAgo, "task-reopen-expired");
    db.prepare("UPDATE changes SET diff = json_set(diff, '$.verificationReceipt[1].verifiedAt', ?) WHERE entity = 'convo' AND id = ?")
      .run(eightDaysAgo, "task-reopen-expired");

    await assert.rejects(
      () => reopenTask({ store: store as never, timeZone: "UTC", actor: HUMAN_ACTOR }, "task-reopen-expired"),
      (err: unknown) => err instanceof Refusal && err.code === "reopen_window_expired",
    );
    assert.equal(store.readTask("task-reopen-expired")?.task.status, "done");

    const histExpired = store.decisionHistory(null, 50) as Array<Record<string, unknown>>;
    const expRow = histExpired.find((r) => r.id === "task-reopen-expired");
    assert.equal(expRow?.reopenable, false);
    assert.equal(expRow?.reopened, false);
  });
});
