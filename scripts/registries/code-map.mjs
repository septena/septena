import path from "node:path";
import fs from "node:fs";
import { REPO, assert } from "./lib/common.mjs";

// The code map (ADR 0050, AS9): public claims and the file that keeps each.
// No bindings: septena.app renders it. Every path must exist in this repo, so
// a rename here fails before the site's own check does.
export function validateCodeMap(map, caps) {
  assert(map.repo === "septena/septena" && map.branch === "main", "code-map.json: repo must be septena/septena on main");
  assert(Array.isArray(map.entries) && map.entries.length > 0, "code-map.json: entries must be a non-empty array");
  const ids = new Set();
  for (const e of map.entries) {
    assert(typeof e.id === "string" && /^[a-z0-9-]+$/.test(e.id), `code-map.json: bad id ${JSON.stringify(e.id)}`);
    assert(!ids.has(e.id), `code-map.json: duplicate id ${e.id}`);
    ids.add(e.id);
    assert(typeof e.label === "string" && e.label.trim() && !/[\u2013\u2014]/.test(e.label), `code-map.json: ${e.id} needs a label without en or em dashes`);
    assert(typeof e.path === "string" && !e.path.startsWith("/") && !e.path.includes(".."), `code-map.json: ${e.id} path must be relative to the repo`);
    const full = path.join(REPO, e.path);
    assert(fs.existsSync(full), `code-map.json: ${e.id} path ${e.path} does not exist`);
    assert(fs.statSync(full).isDirectory() === e.path.endsWith("/"), `code-map.json: ${e.id} path ${e.path}: a folder ends in /, a file does not`);
    if (e.feature !== undefined) assert(caps.capabilities[e.feature], `code-map.json: ${e.id} feature ${e.feature} is not in capabilities.json`);
  }
}
