import path from "node:path";
import fs from "node:fs";
import { REPO, assert, readJSON } from "./lib/common.mjs";

export function validateConformance() {
  const dir = path.join(REPO, "registry/conformance");
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  assert(files.length > 0, "registry/conformance must contain at least one fixture file");
  for (const f of files) {
    const data = readJSON(`registry/conformance/${f}`);
    if (f.endsWith(".schema.json")) {
      assert(typeof data.$schema === "string" && data.$schema.length > 0, `registry/conformance/${f}: missing $schema`);
      assert(data.type === "object", `registry/conformance/${f}: root type must be object`);
    } else {
      assert(data.version === 1, `registry/conformance/${f}: version must be 1`);
    }
  }
}
