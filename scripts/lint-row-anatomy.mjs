#!/usr/bin/env node
// Row anatomy parity (ADR 0068, mz 2026-12-01): every platform draws the task
// checkbox from `registry/surfaces.json` `taskRow.box`, and nothing else.
//
// The Mac once drew an amber ring around the box for a fresh agent task. No
// other platform drew it and no registry entry named it. This check makes
// that class of drift loud:
//   1. coverage  every renderer tags each box part it draws (`row-mark: <id>`),
//                or lists the part in `gaps` with its issue. Trailing and
//                title-end items may carry a tag; no coverage check applies.
//   2. unknown   a `row-mark:` tag names a part the registry does not list.
//   3. stale     a gap entry whose tag now appears.
//   4. retired   a removed mark comes back (`retired` patterns).
//   5. raw color a hard-coded color in a renderer file: row colors are tokens.
//
// A brand-new mark with no tag and a token color still passes: the rule that
// a mark is a registry entry first lives in the registry description and in
// AGENTS.md. Review holds that line.
//
// Usage: node scripts/lint-row-anatomy.mjs [--root <repo>] [--config <json>] [--registry <surfaces.json>]
// The site and the orb run it with their own config.

import { readFileSync, existsSync } from "node:fs";
import { resolve, extname } from "node:path";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const here = new URL("..", import.meta.url).pathname;
const root = resolve(arg("--root", here));
const config = JSON.parse(readFileSync(resolve(arg("--config", resolve(here, "scripts/row-anatomy.json"))), "utf8"));
const surfaces = JSON.parse(readFileSync(resolve(arg("--registry", resolve(here, "registry/surfaces.json"))), "utf8"));

const box = surfaces.taskRow.box;
const partIds = [...box.forms, box.dot, ...box.marks].map((p) => p.id);
const known = new Set(partIds);
// A gap may also name a trailing or title-end item the platform does not draw yet.
const gapKnown = new Set([...partIds, ...(surfaces.taskRow.trailing ?? []).map((i) => i.id), ...(surfaces.taskRow.titleEnd ?? []).map((i) => i.id)]);
const failures = [];
const fail = (msg) => failures.push(msg);

const TAG = /row-mark:([^\n*]*)/g;
const ID = /taskRow\.[A-Za-z.]+[A-Za-z]/g;

const gapFor = new Map();
for (const g of config.gaps ?? []) {
  // A gap is a part the platform does not draw yet (an issue), or never can
  // (`notApplicable` with the reason, e.g. the orb shows only Today tasks).
  const ok = /^https:\/\/github\.com\/[^/]+\/[^/]+\/issues\/\d+$/.test(g.issue ?? "") || (typeof g.notApplicable === "string" && g.notApplicable.length > 0);
  if (!ok) fail(`gap for ${g.platform} needs an issue URL or a notApplicable reason`);
  for (const id of g.ids) gapFor.set(`${g.platform} ${id}`, g.issue ?? `n/a: ${g.notApplicable}`);
}

for (const [platform, files] of Object.entries(config.renderers)) {
  const tagged = new Set();
  for (const rel of files) {
    const path = resolve(root, rel);
    if (!existsSync(path)) { fail(`${platform}: renderer ${rel} does not exist; update scripts/row-anatomy.json`); continue; }
    const text = readFileSync(path, "utf8");
    const lines = text.split("\n");

    for (const m of text.matchAll(TAG)) {
      for (const id of m[1].match(ID) ?? []) {
        if (!gapKnown.has(id)) fail(`${rel}: row-mark tag names "${id}", which taskRow does not list`);
        tagged.add(id);
      }
    }

    for (const r of config.retired ?? []) {
      const re = new RegExp(r.pattern);
      lines.forEach((l, i) => { if (re.test(l)) fail(`${rel}:${i + 1}: retired mark /${r.pattern}/ is back. ${r.reason}`); });
    }

    const colorPattern = config.rawColor?.[extname(rel)];
    if (colorPattern) {
      const re = new RegExp(colorPattern);
      const allow = (config.rawColorAllow ?? []).filter((a) => a.file === rel);
      lines.forEach((l, i) => {
        if (!re.test(l) || /^\s*(\/\/|\*|\/\*)/.test(l) || l.includes("septena-lint:allow row-raw-color")) return;
        if (allow.some((a) => l.includes(a.contains))) return;
        fail(`${rel}:${i + 1}: hard-coded color in a row renderer; use a tokens.json color. ${l.trim().slice(0, 100)}`);
      });
    }
  }

  for (const id of partIds) {
    const gap = gapFor.get(`${platform} ${id}`);
    if (!tagged.has(id) && !gap) fail(`${platform}: no draw site tagged "row-mark: ${id}". Draw it as the registry says, or add a gap with an issue.`);
    }
  // Trailing and title-end items may carry a tag too. A tagged item has no gap.
  for (const id of tagged) {
    const gap = gapFor.get(`${platform} ${id}`);
    if (gap) fail(`${platform}: "${id}" is tagged now; remove its gap (${gap}) from scripts/row-anatomy.json`);
  }
}

for (const key of gapFor.keys()) {
  const [platform, id] = key.split(" ");
  if (!(platform in config.renderers)) fail(`gap names unknown platform "${platform}"`);
  if (!gapKnown.has(id)) fail(`gap names "${id}", which taskRow does not list`);
}

if (failures.length) {
  console.error(`row-anatomy: ${failures.length} problem(s)`);
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}
console.log(`row-anatomy: ok (${Object.keys(config.renderers).length} platforms, ${partIds.length} box parts, ${gapFor.size} tracked gaps)`);
