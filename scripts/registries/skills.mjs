import path from "node:path";
import fs from "node:fs";
import { REPO, assert } from "./lib/common.mjs";

// skills/<name>/SKILL.md (ADR 0050 §6, AS6 #627): one procedure per skill, the
// site serves each at septena.app/skills/<name>/SKILL.md. The frontmatter has
// `name` (the folder) and `description`. Every tool a skill names must be one
// the backend registers, and backend/skill.md (the full brief) links each one.
export function validateSkills(mcpTools) {
  const dir = path.join(REPO, "skills");
  const names = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  assert(names.length > 0, "skills/: no skills");
  const brief = fs.readFileSync(path.join(REPO, "backend/skill.md"), "utf8");
  for (const name of names) {
    const rel = `skills/${name}/SKILL.md`;
    assert(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name), `${rel}: the folder name must be lowercase words joined by hyphens`);
    assert(fs.existsSync(path.join(REPO, rel)), `${rel}: missing`);
    const text = fs.readFileSync(path.join(REPO, rel), "utf8");
    const fm = text.match(/^---\n([\s\S]*?)\n---\n/);
    assert(fm, `${rel}: needs YAML frontmatter with name and description`);
    const field = (key) => fm[1].match(new RegExp(`^${key}: (.+)$`, "m"))?.[1]?.trim();
    assert(field("name") === name, `${rel}: frontmatter name must be "${name}"`);
    const description = field("description");
    assert(description && description.length <= 1024, `${rel}: frontmatter needs a description of at most 1024 characters`);
    assert(!/[\u2013\u2014]/.test(text), `${rel}: no em or en dashes`);
    for (const [tool] of text.matchAll(/\btasks_[a-z_]+\b/g)) {
      assert(mcpTools.has(tool), `${rel}: names "${tool}", which the backend does not register (scripts/lib/mcp-tools.mjs)`);
    }
    assert(brief.includes(`https://septena.app/skills/${name}/SKILL.md`), `backend/skill.md: link the skill ${name} (https://septena.app/skills/${name}/SKILL.md)`);
  }
}
