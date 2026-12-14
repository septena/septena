#!/usr/bin/env node
// Which keys of Septena/Localizable.xcstrings come from the registry, and which
// are Apple's own (#946, docs/SITE_LOCALIZATION_SPEC.md §7).
//
//   node scripts/catalog-sources.mjs          one line per key: source, key, Swift files
//   node scripts/catalog-sources.mjs --check  fails on an unclassified key
//
// A key is `registry` when its comment says the generator wrote it, or when the
// registry owns its text (registry/l10n/en.json): a key that Swift also
// extracts keeps Xcode's comment (scripts/registries/l10n.mjs). Every other key
// is `extracted`, and must be in scripts/english-copy-baseline.json (it waits
// for its move into the registry) or in scripts/apple-only-strings.json:
// `entries` stay Apple-only, `waiting` move with an issue but the english-copy
// lint cannot see them. The Swift files come from the tracked sources, tests
// excluded. A literal matches a key when both are equal, or when an
// interpolation `\(…)` stands where the key has `%@` or `%lld`. A plain
// `git grep -F` cannot do that. Node built-ins only.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GENERATED_COMMENT_PREFIX, catalogKey } from "./registries/l10n.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = "Septena/Localizable.xcstrings";
const ALLOWLIST = "scripts/apple-only-strings.json";
const BASELINE = "scripts/english-copy-baseline.json";
export const HOLE = "\u0001";
// A `\` at the end of a line in a multi-line literal, before the indentation goes.
const CONTINUED = "\u0002";

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const readJSON = (rel) => JSON.parse(read(rel));
/**
 * The literal forms a catalog key can have in source: the key itself (a format
 * string), and the key with a hole for each specifier (an interpolation).
 */
export const literalForms = (key) =>
  new Set([key, key.replace(/%%|%(?:\d+\$)?(?:lld|ld|d|@|f|\.\d+f)/g, (m) => (m === "%%" ? "%" : HOLE))]);

/** Every string literal in Swift source, with each interpolation as a hole. */
export function swiftLiterals(source) {
  const out = [];
  let i = 0;

  function literal() {
    let hashes = 0;
    while (source[i] === "#") { hashes++; i++; }
    const quote = source.startsWith('"""', i) ? '"""' : '"';
    i += quote.length;
    const close = quote + "#".repeat(hashes);
    const escape = "\\" + "#".repeat(hashes);
    let text = "";
    while (i < source.length && !source.startsWith(close, i)) {
      if (!source.startsWith(escape, i)) { text += source[i++]; continue; }
      i += escape.length;
      const c = source[i++];
      if (c === "(") { code(")"); text += HOLE; }
      else if (c === "u" && source[i] === "{") {
        const end = source.indexOf("}", i);
        text += String.fromCodePoint(parseInt(source.slice(i + 1, end), 16));
        i = end + 1;
      } else if (/\s/.test(c) && /^[ \t\r]*\n/.test(source.slice(i - 1))) {
        // Keep the newline, so the next line still loses its indentation below.
        i = source.indexOf("\n", i - 1) + 1;
        text += CONTINUED + "\n";
      } else text += { n: "\n", t: "\t", r: "\r", 0: "\0" }[c] ?? c;
    }
    i += close.length;
    if (quote === '"""') {
      // Drop the first newline, the last line and its indentation from each line.
      const lines = text.split("\n");
      const indent = lines.pop().length;
      lines.shift();
      text = lines.map((line) => line.slice(indent)).join("\n").replaceAll(CONTINUED + "\n", "");
    }
    out.push(text);
  }

  /** Reads code to the end of the file, or to the `)` that closes an interpolation. */
  function code(until) {
    let depth = 0;
    while (i < source.length) {
      const c = source[i];
      if (source.startsWith("//", i)) {
        const end = source.indexOf("\n", i);
        i = end === -1 ? source.length : end;
      } else if (source.startsWith("/*", i)) {
        const end = source.indexOf("*/", i + 2);
        i = end === -1 ? source.length : end + 2;
      } else if (c === '"' || (c === "#" && /^#+"/.test(source.slice(i, i + 8)))) {
        literal();
      } else {
        i++;
        if (c === "(") depth++;
        else if (c === ")") {
          if (depth === 0 && until === ")") return;
          depth--;
        }
      }
    }
  }

  code(null);
  return out;
}

/** Literal → the tracked app Swift files that spell it. */
function swiftIndex() {
  const files = execFileSync("git", ["ls-files", "*.swift"], { cwd: ROOT, encoding: "utf8" })
    .split("\n")
    // Generated registry code holds keys the registry owns and English fallbacks, never an extracted lookup.
    .filter((file) => file && !/Tests\/|\/Generated\//.test(file));
  const index = new Map();
  for (const file of files) {
    for (const text of new Set(swiftLiterals(read(file)))) {
      if (!index.has(text)) index.set(text, []);
      index.get(text).push(file);
    }
  }
  return index;
}

function main() {
  const strings = readJSON(CATALOG).strings;
  const registryKeys = new Set(
    Object.entries(readJSON("registry/l10n/en.json")).map(([key, row]) => catalogKey({ key, english: row.text ?? row.forms })),
  );
  const isRegistry = (key) => registryKeys.has(key) || strings[key].comment?.startsWith(GENERATED_COMMENT_PREFIX) === true;
  const extracted = Object.keys(strings).filter((key) => !isRegistry(key));

  if (!process.argv.includes("--check")) {
    const index = swiftIndex();
    for (const key of Object.keys(strings)) {
      const users = () => [...new Set([...literalForms(key)].flatMap((form) => index.get(form) ?? []))].join(" ");
      console.log((isRegistry(key) ? ["registry", JSON.stringify(key)] : ["extracted", JSON.stringify(key), users()]).join("\t"));
    }
    process.exit(0);
  }

  const { entries, waiting } = readJSON(ALLOWLIST);
  const allow = [...entries, ...waiting];
  const baseline = new Set(
    readJSON(BASELINE).entries
      .filter((entry) => entry.file.endsWith(".swift"))
      .flatMap((entry) => swiftLiterals(`"${entry.literal}"`).slice(-1)),
  );
  const allowed = new Set(allow.map((entry) => entry.key));
  const problems = [];
  for (const key of extracted) {
    if (!allowed.has(key) && ![...literalForms(key)].some((form) => baseline.has(form))) {
      problems.push(`${CATALOG}: unclassified key ${JSON.stringify(key)}`);
    }
  }
  const isExtracted = new Set(extracted);
  for (const entry of allow) {
    if (!isExtracted.has(entry.key)) problems.push(`${ALLOWLIST}: ${JSON.stringify(entry.key)} is not an extracted catalog key; remove it`);
    if (!entry.reason?.trim()) problems.push(`${ALLOWLIST}: ${JSON.stringify(entry.key)} has no reason`);
  }
  for (const entry of waiting) {
    if (!/^#\d+$/.test(entry.issue ?? "")) problems.push(`${ALLOWLIST}: ${JSON.stringify(entry.key)} is waiting with no issue`);
  }
  if (problems.length) {
    console.log(problems.join("\n"));
    console.log(
      `catalog-sources: ${problems.length} problem(s). Move the text into registry/*.json, or add a key that stays ` +
        `Apple-only to ${ALLOWLIST} with a reason.`,
    );
    process.exit(1);
  }
  const inBaseline = extracted.filter((key) => !allowed.has(key)).length;
  console.log(
    `catalog-sources: ok (${Object.keys(strings).length} keys: ${Object.keys(strings).length - extracted.length} registry, ` +
      `${entries.length} Apple-only, ${waiting.length} waiting, ${inBaseline} in the english-copy baseline)`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
