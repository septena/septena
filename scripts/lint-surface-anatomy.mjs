#!/usr/bin/env node
// Surface anatomy parity (#1503, mz 2026-12-09): every platform draws each
// part of a screen that the registry lists, and no part the registry does not
// list. It generalizes scripts/lint-row-anatomy.mjs from the task row to whole
// screens.
//
// A screen in registry/surfaces.json lists its parts in `anatomy.parts`
// (`doing` first). scripts/surface-anatomy.json lists the renderer files per
// platform. Each draw site carries `surface-part: <surface>.<part>`; one tag
// line can name several parts. The checks:
//   1. coverage  each platform tags every listed part, or lists it in `gaps`
//                with an open issue or a notApplicable reason.
//   2. unknown   a tag names a part that the registry does not list (a
//                platform-only part).
//   3. stale     a gap whose tag is now present.
//   4. config    every surface with an anatomy has renderers, and every
//                renderer file exists.
//
// Usage: node scripts/lint-surface-anatomy.mjs [--root <repo>] [--config <json>] [--registry <surfaces.json>]

import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { surfaceAnatomies } from "./registries/task-surfaces.mjs";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const here = new URL("..", import.meta.url).pathname;
const root = resolve(arg("--root", here));
const configPath = resolve(arg("--config", resolve(here, "scripts/surface-anatomy.json")));
const config = JSON.parse(readFileSync(configPath, "utf8"));
const surfaces = JSON.parse(readFileSync(resolve(arg("--registry", resolve(here, "registry/surfaces.json"))), "utf8"));

const failures = [];
const fail = (msg) => failures.push(msg);

// The tag runs to the end of the line or a comment close. Text in parentheses
// after the ids is a note, not an id.
const TAG = /surface-part:([^\n*]*)/g;
const ID = /(?<![\w.])[a-z][A-Za-z]*\.[a-z][A-Za-z]*(?![\w.])/g;

let anatomies;
try {
  anatomies = surfaceAnatomies(surfaces);
} catch (e) {
  fail(e.message);
  anatomies = {};
}
const known = new Set(Object.entries(anatomies).flatMap(([s, ids]) => ids.map((id) => `${s}.${id}`)));

let parts = 0;
let gaps = 0;
for (const [surface, ids] of Object.entries(anatomies)) {
  const entry = config.surfaces?.[surface];
  if (!entry) { fail(`${surface}: the registry lists an anatomy, but scripts/surface-anatomy.json has no renderers for it`); continue; }
  const partIds = ids.map((id) => `${surface}.${id}`);
  parts += partIds.length;

  const gapFor = new Map();
  for (const g of entry.gaps ?? []) {
    const ok = /^https:\/\/github\.com\/[^/]+\/[^/]+\/issues\/\d+$/.test(g.issue ?? "") || (typeof g.notApplicable === "string" && g.notApplicable.length > 0);
    if (!ok) fail(`${surface}: gap for ${g.platform} needs an issue URL or a notApplicable reason`);
    if (!(g.platform in entry.renderers)) fail(`${surface}: gap names unknown platform "${g.platform}"`);
    for (const id of g.ids ?? []) {
      if (!partIds.includes(id)) fail(`${surface}: gap names "${id}", which ${surface}.anatomy does not list`);
      gapFor.set(`${g.platform} ${id}`, g.issue ?? `n/a: ${g.notApplicable}`);
      gaps += 1;
    }
  }

  for (const [platform, files] of Object.entries(entry.renderers)) {
    const tagged = new Set();
    for (const rel of files) {
      const path = resolve(root, rel);
      if (!existsSync(path)) { fail(`${surface} ${platform}: renderer ${rel} does not exist; update scripts/surface-anatomy.json`); continue; }
      const text = readFileSync(path, "utf8");
      for (const m of text.matchAll(TAG)) {
        const head = m[1].split("(")[0];
        const found = head.match(ID) ?? [];
        if (found.length === 0) fail(`${rel}: a surface-part tag names no part`);
        for (const id of found) {
          if (!known.has(id)) fail(`${rel}: surface-part tag names "${id}", which no anatomy in registry/surfaces.json lists. Add the part to the registry first, for every platform.`);
          tagged.add(id);
        }
      }
    }
    for (const id of partIds) {
      const gap = gapFor.get(`${platform} ${id}`);
      if (!tagged.has(id) && !gap) fail(`${platform}: no draw site tagged "surface-part: ${id}". Draw it as docs and the registry say, or add a gap with an issue to scripts/surface-anatomy.json.`);
      if (tagged.has(id) && gap) fail(`${platform}: "${id}" is tagged now; remove its gap (${gap}) from scripts/surface-anatomy.json`);
    }
  }
}

for (const surface of Object.keys(config.surfaces ?? {})) {
  if (!(surface in anatomies)) fail(`scripts/surface-anatomy.json names "${surface}", which has no anatomy in registry/surfaces.json`);
}

if (failures.length) {
  console.error(`surface-anatomy: ${failures.length} problem(s)`);
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}
console.log(`surface-anatomy: ok (${Object.keys(anatomies).length} surface(s), ${parts} parts, ${gaps} tracked gaps)`);
