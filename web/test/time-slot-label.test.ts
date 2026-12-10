import assert from "node:assert/strict";
import { test } from "node:test";
import { timeSlotLabel } from "../src/lib/timeSlot.ts";

test("start only", () => assert.equal(timeSlotLabel("14:00", null), "14:00"));
test("start and end", () => assert.equal(timeSlotLabel("14:00", 60), "14:00–15:00"));
test("wraps past midnight", () => assert.equal(timeSlotLabel("23:30", 60), "23:30–00:30"));
test("short duration ignored", () => assert.equal(timeSlotLabel("09:00", 2), "09:00"));
test("bad start", () => assert.equal(timeSlotLabel("25:00", 30), null));
