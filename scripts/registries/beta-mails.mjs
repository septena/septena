import { assert, stringsOf } from "./lib/common.mjs";

// ---- beta-mails.json (ADR 0064, #1569) ----
export const BETA_MAIL_IDS = ["welcome", "addedPlatform", "checkin", "question", "story", "launch"];
export const BETA_MAIL_SLOTS = ["install", "checklist", "answers", "questions"];
export const BETA_MAIL_WHEN = ["unclaimed", "storyOpen"];
export const BETA_MAIL_PLACEHOLDERS = new Set(["email", "claimUrl", "optInUrl", "endDate", "storySubject", "url"]);
export function validateBetaMails(mails) {
  assert(mails.version === 1, "beta-mails.json: version must be 1");
  for (const k of ["apple", "android", "androidLater"]) assert(typeof mails.install?.[k] === "string" && mails.install[k].trim(), `beta-mails.json: install.${k} missing`);
  assert(mails.install.android.includes("{optInUrl}"), "beta-mails.json: install.android needs {optInUrl}");
  assert(JSON.stringify(Object.keys(mails.mails ?? {})) === JSON.stringify(BETA_MAIL_IDS), `beta-mails.json: mails must be ${BETA_MAIL_IDS.join(", ")}`);
  for (const id of BETA_MAIL_IDS) {
    const m = mails.mails[id];
    assert(typeof m.transactional === "boolean", `beta-mails.json: ${id}.transactional must be a boolean`);
    assert(typeof m.subject === "string" && m.subject.trim(), `beta-mails.json: ${id}.subject missing`);
    assert(Array.isArray(m.blocks) && m.blocks.length > 0, `beta-mails.json: ${id}.blocks missing`);
    for (const b of m.blocks) {
      const keys = Object.keys(b).filter((k) => k !== "when").sort().join(",");
      assert(["p", "slot", "button,href"].includes(keys), `beta-mails.json: ${id} has a block that is not { p }, { slot } or { button, href }`);
      if ("when" in b) assert(BETA_MAIL_WHEN.includes(b.when), `beta-mails.json: ${id} has a block whose when is not ${BETA_MAIL_WHEN.join(", ")}`);
      if ("slot" in b) assert(BETA_MAIL_SLOTS.includes(b.slot), `beta-mails.json: ${id} has an unknown slot "${b.slot}"`);
      if (b.href) assert(/^https:\/\/septena\.app\//.test(b.href) || b.href === "{url}", `beta-mails.json: ${id} button must link to septena.app or {url}`);
    }
  }
  for (const k of ["line", "askTitle", "askBody", "askButton", "doneTitle", "doneBody", "goneTitle", "goneBody"]) {
    assert(typeof mails.unsubscribe?.[k] === "string" && mails.unsubscribe[k].trim(), `beta-mails.json: unsubscribe.${k} missing`);
  }
  assert(mails.unsubscribe.line.includes("{url}"), "beta-mails.json: unsubscribe.line needs {url}");
  for (const [p, v] of stringsOf(mails, "beta-mails")) {
    assert(!/[–—]/.test(v), `beta-mails.json: ${p} contains an em or en dash`);
    for (const [, name] of v.matchAll(/\{(\w+)\}/g)) assert(BETA_MAIL_PLACEHOLDERS.has(name), `beta-mails.json: ${p} has unknown placeholder {${name}}`);
  }
}
