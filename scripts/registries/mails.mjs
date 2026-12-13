import { assert, stringsOf } from "./lib/common.mjs";

// ---- mails.json (ADR 0076 decision 6, #1232) ----
export const MAIL_IDS = ["welcome", "trialEnding", "trialEnded", "lapseWarning", "inactiveWarning"];
/// The plan a block can be for (#1585): the account's plan when the mail is sent.
export const MAIL_PLANS = ["trial", "free", "paid"];
export const MAIL_PLACEHOLDERS = new Set(["trialDays", "endDate", "devices", "memory", "checkoutNotice", "url", "date"]);
export function validateMails(mails) {
  assert(mails.version === 1, "mails.json: version must be 1");
  assert(typeof mails.fromName === "string" && mails.fromName.trim(), "mails.json: fromName missing");
  assert(JSON.stringify(Object.keys(mails.mails)) === JSON.stringify(MAIL_IDS), `mails.json: mails must be ${MAIL_IDS.join(", ")}`);
  for (const id of MAIL_IDS) {
    const m = mails.mails[id];
    assert(typeof m.transactional === "boolean", `mails.json: ${id}.transactional must be a boolean`);
    assert(typeof m.subject === "string" && m.subject.trim(), `mails.json: ${id}.subject missing`);
    assert(Array.isArray(m.blocks) && m.blocks.length > 0, `mails.json: ${id}.blocks missing`);
    for (const b of m.blocks) {
      const keys = Object.keys(b).filter((k) => k !== "plan").sort().join(",");
      assert(["p", "ul", "button,href"].includes(keys), `mails.json: ${id} has a block that is not { p }, { ul } or { button, href }`);
      if ("plan" in b) assert(MAIL_PLANS.includes(b.plan), `mails.json: ${id} has a block whose plan is not ${MAIL_PLANS.join(", ")}`);
      if (b.href) assert(/^https:\/\/septena\.app\//.test(b.href), `mails.json: ${id} button must link to septena.app`);
      if (b.ul) assert(Array.isArray(b.ul) && b.ul.length > 0, `mails.json: ${id} has an empty list`);
    }
  }
  for (const k of ["line", "askTitle", "askBody", "askButton", "doneTitle", "doneBody", "goneTitle", "goneBody"]) {
    assert(typeof mails.unsubscribe?.[k] === "string" && mails.unsubscribe[k].trim(), `mails.json: unsubscribe.${k} missing`);
  }
  assert(mails.unsubscribe.line.includes("{url}"), "mails.json: unsubscribe.line needs {url}");
  for (const [p, v] of stringsOf(mails, "mails")) {
    assert(!/[–—]/.test(v), `mails.json: ${p} contains an em or en dash`);
    for (const [, name] of v.matchAll(/\{(\w+)\}/g)) assert(MAIL_PLACEHOLDERS.has(name), `mails.json: ${p} has unknown placeholder {${name}}`);
  }
}
