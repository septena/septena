import { test } from "node:test";
import assert from "node:assert/strict";
import { validateImportSources } from "./import-sources.mjs";
import { docs } from "./lib/test-support.mjs";

test("import-sources: the registry validates", () => {
  validateImportSources(docs.importSources, docs.caps);
});

test("import-sources: a broken document fails", () => {
  assert.throws(() => validateImportSources({}, docs.caps));
});
