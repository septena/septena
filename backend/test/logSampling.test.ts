import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isAlwaysLogged, parseSampleRate, shouldLogEvent } from "../src/util.ts";

describe("log sampling (ADR 0074 S6)", () => {
  it("drops routine info events at rate 0", () => {
    assert.equal(shouldLogEvent("task_created", { userId: "u" }, 0), false);
  });

  it("keeps problem events at rate 0", () => {
    assert.equal(shouldLogEvent("x", { level: "error" }, 0), true);
    assert.equal(shouldLogEvent("x", { level: "warn" }, 0), true);
    assert.equal(shouldLogEvent("limit_would_block", {}, 0), true);
    assert.equal(shouldLogEvent("limit_blocked", {}, 0), true);
    assert.equal(shouldLogEvent("entitlement_would_block", {}, 0), true);
    assert.equal(shouldLogEvent("identity_backfill_conflict", {}, 0), true);
    assert.equal(shouldLogEvent("fcm_send_failed", { status: 502 }, 0), true);
    assert.equal(shouldLogEvent("testflight_feedback", { ok: false }, 0), true);
    assert.equal(shouldLogEvent("account_summary_failed", { error: "x" }, 0), true);
    assert.equal(shouldLogEvent("account_sweep", {}, 0), true);
    assert.equal(isAlwaysLogged("task_created", { status: 200 }), false);
  });

  it("keeps everything at rate 1 and samples between", () => {
    assert.equal(shouldLogEvent("task_created", {}, 1), true);
    assert.equal(shouldLogEvent("task_created", {}, 0.1, () => 0.05), true);
    assert.equal(shouldLogEvent("task_created", {}, 0.1, () => 0.5), false);
  });

  it("reads the rate and falls back to 1 on bad input", () => {
    assert.equal(parseSampleRate(undefined), 1);
    assert.equal(parseSampleRate("0.1"), 0.1);
    assert.equal(parseSampleRate("0"), 0);
    assert.equal(parseSampleRate("abc"), 1);
    assert.equal(parseSampleRate("2"), 1);
    assert.equal(parseSampleRate("-1"), 1);
  });
});
