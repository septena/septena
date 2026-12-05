import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(__dirname, "../../..");
export const CHECK = process.argv.includes("--check");
// `--seed-l10n <lang>`: one-time import of <lang> translations for registry
// keys out of `Septena/Localizable.xcstrings` into `registry/l10n/<lang>.json`.
export const SEED_LANG = (() => {
  const i = process.argv.indexOf("--seed-l10n");
  return i === -1 ? null : process.argv[i + 1];
})();

export const readJSON = (rel) => {
  const full = path.join(REPO, rel);
  try {
    return JSON.parse(fs.readFileSync(full, "utf8"));
  } catch (err) {
    throw new Error(`Failed to parse ${rel}: ${err.message}`);
  }
};

export function assert(cond, msg) {
  if (!cond) throw new Error(`registry validation failed: ${msg}`);
}

/** Every string in a JSON value, with its path. */
export function stringsOf(node, p, out = []) {
  if (typeof node === "string") out.push([p, node]);
  else if (Array.isArray(node)) node.forEach((v, i) => stringsOf(v, `${p}.${i}`, out));
  else if (node && typeof node === "object") for (const [k, v] of Object.entries(node)) if (k !== "description") stringsOf(v, `${p}.${k}`, out);
  return out;
}

export function writeOrCheck(rel, content) {
  const full = path.join(REPO, rel);
  const existing = fs.existsSync(full) ? fs.readFileSync(full, "utf8") : null;
  if (CHECK) {
    if (existing !== content) {
      throw new Error(`generated file out of date: ${rel} (run: node scripts/gen-registries.mjs)`);
    }
    return false;
  }
  if (existing === content) return false;
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, "utf8");
  return true;
}
