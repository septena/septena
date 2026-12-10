import assert from "node:assert/strict";
import test from "node:test";
import { isPointerSelectClick } from "../src/lib/rowPointer.ts";

const click = (pointerType?: string, detail = 1, type = "click") => ({
  type,
  detail,
  nativeEvent: pointerType ? ({ pointerType } as unknown as Event) : undefined,
});

function withWindow<T>(coarse: boolean, run: () => T): T {
  const g = globalThis as unknown as { window?: unknown };
  const before = g.window;
  g.window = { matchMedia: () => ({ matches: coarse }) };
  try {
    return run();
  } finally {
    if (before === undefined) delete g.window;
    else g.window = before;
  }
}

test("a mouse click selects the row", () => {
  assert.equal(isPointerSelectClick(click("mouse")), true);
});

test("touch and pen taps open the row", () => {
  assert.equal(isPointerSelectClick(click("touch")), false);
  assert.equal(isPointerSelectClick(click("pen")), false);
});

test("the keyboard opens the row", () => {
  assert.equal(isPointerSelectClick(click(undefined, 1, "keydown")), false);
  assert.equal(isPointerSelectClick(click("mouse", 1, "keyup")), false);
});

test("a click with detail 0 is not a pointer click", () => {
  assert.equal(isPointerSelectClick(click(undefined, 0)), false);
});

test("without a pointer type a fine pointer selects and a coarse one opens", () => {
  assert.equal(withWindow(false, () => isPointerSelectClick(click(undefined, 1))), true);
  assert.equal(withWindow(true, () => isPointerSelectClick(click(undefined, 1))), false);
});
