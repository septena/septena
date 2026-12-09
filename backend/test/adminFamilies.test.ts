import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();
const { byFamily } = await import("../src/admin/plausible.ts");

describe("admin: entry pages by family", () => {
  it("sums visits per family, maps a trailing slash, and counts an unknown page as other", () => {
    const rows = [
      { name: "/", visitors: 10, n: 12, rate: null },
      { name: "/compare/things/", visitors: 3, n: 3, rate: null },
      { name: "/compare", visitors: 2, n: 2, rate: null },
      { name: "/old-page", visitors: 1, n: 1, rate: null },
    ];
    const families = { "/": "front", "/compare": "switch", "/compare/things": "switch" };
    assert.deepEqual(byFamily(rows, families), [
      { name: "front", visitors: 10, n: 12, rate: null },
      { name: "switch", visitors: 5, n: 5, rate: null },
      { name: "other", visitors: 1, n: 1, rate: null },
    ]);
  });
});
