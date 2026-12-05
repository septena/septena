import path from "node:path";
import fs from "node:fs";
import { REPO, assert } from "./lib/common.mjs";

export function validateSourcePrompts(file) {
  assert(file.version === 1, "source-prompts.json: version must be 1");
  const skills = new Set();
  const prompts = new Set();
  for (const k of file.skills) {
    assert(/^[a-z]+(-[a-z]+)*$/.test(k.id) && !skills.has(k.id), `source-prompts.json: bad or duplicate skill "${k.id}"`);
    skills.add(k.id);
    assert(fs.existsSync(path.join(REPO, "skills", k.id, "SKILL.md")), `source-prompts.json: skills/${k.id}/SKILL.md is missing`);
    assert(/^[a-z]+(_[a-z]+)*$/.test(k.prompt) && !prompts.has(k.prompt), `source-prompts.json: bad or duplicate prompt "${k.prompt}"`);
    prompts.add(k.prompt);
    for (const f of ["title", "description"]) assert(typeof k[f] === "string" && k[f].length > 0 && !/[–—]/.test(k[f]), `source-prompts.json: ${k.id} needs a ${f} with no em or en dash`);
  }
  const ids = new Set();
  for (const s of file.sources) {
    assert(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(s.id) && !ids.has(s.id), `source-prompts.json: bad or duplicate source "${s.id}"`);
    ids.add(s.id);
    assert(typeof s.name === "string" && s.name.length > 0, `source-prompts.json: ${s.id} needs a name`);
    assert(skills.has(s.skill), `source-prompts.json: ${s.id} names unknown skill "${s.skill}"`);
    assert(typeof s.access === "string" && s.access.length > 0, `source-prompts.json: ${s.id} needs access`);
    assert(s.validated === null || /^\d{4}-\d{2}-\d{2}$/.test(s.validated), `source-prompts.json: ${s.id} validated is a date or null`);
    assert(typeof s.path === "string" && /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]+$/.test(s.path) && /^[Mm]/.test(s.path), `source-prompts.json: ${s.id} path must be SVG path data`);
  }
}
