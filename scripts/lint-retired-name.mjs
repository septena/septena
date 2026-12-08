#!/usr/bin/env node
// septask-guard (#1452): the retired app name stays out of tracked files.
//
// Runs `git grep -i` for the old name over tracked files and fails on each hit
// in a file that scripts/septask-allowlist.txt does not list. The allowlist has
// one entry per line: `<path or glob> # reason`. `*` matches inside one folder,
// `**` matches across folders. The allowlist and this script are exempt.
//
// Run standalone: node scripts/lint-retired-name.mjs. scripts/verify runs it in the
// lint area. Prints one line per hit; exit 1 on any.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NAME = ["sept", "ask"].join(""); // built in parts so this file does not match itself
const LIST = "scripts/septask-allowlist.txt";
const SELF = "scripts/lint-retired-name.mjs";

const toRegExp = (glob) => {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") { re += ".*"; i++; }
    else if (c === "*") re += "[^/]*";
    else re += c.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
};

const errors = [];
const allow = [];
for (const [i, raw] of readFileSync(path.join(ROOT, LIST), "utf8").split("\n").entries()) {
  const line = raw.trim();
  if (!line || line.startsWith("#")) continue;
  const m = line.match(/^(\S+)\s+#\s*(\S.*)$/);
  if (!m) { errors.push(`${LIST}:${i + 1}: needs "<path or glob> # reason"`); continue; }
  allow.push(toRegExp(m[1]));
}

let out = "";
try {
  out = execFileSync("git", ["grep", "-n", "-i", "-I", "-e", NAME], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 });
} catch (e) {
  if (e.status !== 1) throw e; // status 1 means no hits
}
for (const hit of out.split("\n").filter(Boolean)) {
  const [file, line] = hit.split(":");
  if (file === LIST || file === SELF || allow.some((re) => re.test(file))) continue;
  errors.push(`${file}:${line}: uses the retired app name. Rename it to Septena, or add "${file} # reason" to ${LIST}.`);
}
for (const e of errors) console.log(e);
process.exit(errors.length ? 1 : 0);
