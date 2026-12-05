#!/usr/bin/env node
// Docs freshness gate (factory standards/gates.md section 5).
//
//   node scripts/check-docs.mjs            errors fail; a stale doc warns
//   node scripts/check-docs.mjs --strict   a stale doc fails too
//   node scripts/check-docs.mjs --staged   only the docs a commit is about to affect
//
// A doc under docs/ that describes code has front matter:
//
//   ---
//   verified: 2026-12-05
//   owns:
//     - backend/src/api/beta.ts
//     - web/src/lib/taskPage.ts#taskPageModel
//   ---
//
// A doc is stale when a path in `owns` has a commit after `verified`
// (author date, so a rebase does not change it) or an uncommitted change
// (counts as today). `path#Symbol` asks git for the last commit that touched
// that definition's lines. An `owns` path that does not exist is an error.
// The fix is to read the doc against the code, then change the doc or move
// the date. Never move the date without the read.
//
// Rollout (#1144): a stale doc warns until SEPTENA_DOCS_STRICT=1 or --strict.
// scripts/verify passes --strict when SEPTENA_DOCS_STRICT=1.
// Node built-ins only.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const strict = process.argv.includes('--strict') || process.env.SEPTENA_DOCS_STRICT === '1';
const staged = process.argv.includes('--staged');

const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

function splitOwns(entry) {
  const hash = entry.indexOf('#');
  return hash === -1 ? { path: entry, symbol: null } : { path: entry.slice(0, hash), symbol: entry.slice(hash + 1) };
}
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
const today = () => {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};
function includesOwned(paths, owned) {
  const dir = owned.endsWith('/') ? owned : `${owned}/`;
  for (const path of paths) if (path === owned || path.startsWith(dir)) return true;
  return false;
}

/** A shallow clone dates every file to its one commit. Fetch the history instead of skipping the check. */
function ensureHistory() {
  if (git(['rev-parse', '--is-shallow-repository']).trim() !== 'true') return;
  try {
    git(['fetch', '--quiet', '--unshallow', '--no-tags', 'origin']);
  } catch { /* checked below */ }
  if (git(['rev-parse', '--is-shallow-repository']).trim() === 'true') {
    throw new Error('check-docs: the checkout is shallow and the history could not be fetched. Use fetch-depth: 0.');
  }
}

/** The front matter of a doc: { verified, owns } or null; errors lists a bad field. */
function readFrontMatter(path) {
  const text = readFileSync(join(root, path), 'utf8');
  const match = /^---\n([\s\S]*?)\n---\n/u.exec(text);
  if (!match) return null;
  const fields = { verified: null, owns: [], errors: [] };
  let inOwns = false;
  for (const line of match[1].split('\n')) {
    const verified = /^verified:\s*(\S+)\s*$/u.exec(line);
    if (verified) { fields.verified = verified[1]; inOwns = false; continue; }
    if (/^owns:\s*$/u.test(line)) { inOwns = true; continue; }
    const item = /^\s+-\s+(\S+)\s*$/u.exec(line);
    if (inOwns && item) { fields.owns.push(item[1]); continue; }
    if (line.trim() !== '') fields.errors.push(`unknown front matter line "${line.trim()}"`);
  }
  if (!fields.verified || !/^\d{4}-\d{2}-\d{2}$/u.test(fields.verified)) fields.errors.push('verified must be YYYY-MM-DD');
  if (fields.owns.length === 0) fields.errors.push('owns must list at least one path');
  return fields;
}

function symbolExists(path, symbol) {
  const pattern = new RegExp(`^[A-Za-z_$].*\\b${escapeRe(symbol)}\\b`, 'u');
  return readFileSync(join(root, path), 'utf8').split('\n').some((line) => pattern.test(line));
}

function changeTouchesSymbol(path, symbol, cached) {
  const args = ['diff', '-U0', ...(cached ? ['--cached'] : ['HEAD']), '--', path];
  const name = new RegExp(`\\b${escapeRe(symbol)}\\b`, 'u');
  return git(args).split('\n').some((line) =>
    line.startsWith('@@') || ((line.startsWith('+') || line.startsWith('-')) && !line.startsWith('+++') && !line.startsWith('---'))
      ? name.test(line) : false);
}

function lastChangeDate(entry, pending) {
  const { path, symbol } = splitOwns(entry);
  if (includesOwned(pending, path) && (!symbol || changeTouchesSymbol(path, symbol, false))) return today();
  const args = symbol
    ? ['log', '-1', '--format=%as', '--no-patch', `-L:${symbol}:${path}`]
    : ['log', '-1', '--format=%as', '--', path];
  const out = git(args).trim();
  return out === '' ? null : out;
}

const docPaths = readdirSync(join(root, 'docs'))
  .filter((name) => name.endsWith('.md'))
  .map((name) => `docs/${name}`);

let errors = 0;
let stale = 0;
const warn = (message) => console.warn(`check-docs: ${message}`);
const fail = (message) => { console.error(`check-docs: ${message}`); errors += 1; };

if (staged) {
  // A commit that changes owned code must move `verified` in the same commit.
  const files = new Set(git(['diff', '--cached', '--name-only', '--diff-filter=ACMR']).split('\n').filter(Boolean));
  for (const doc of docPaths) {
    const fields = readFrontMatter(doc);
    if (!fields) continue;
    const touched = fields.owns.filter((entry) => {
      const { path, symbol } = splitOwns(entry);
      return includesOwned(files, path) && (!symbol || changeTouchesSymbol(path, symbol, true));
    });
    if (touched.length === 0) continue;
    const moved = files.has(doc) && git(['diff', '--cached', '-U0', '--', doc]).split('\n').some((line) => /^\+verified:/u.test(line));
    if (moved) continue;
    const message = `${doc} owns ${touched.join(', ')}, which this commit changes. Read the doc against the code, then change the doc or set verified: ${today()} in it.`;
    if (strict) fail(message); else { warn(message); stale += 1; }
  }
} else {
  ensureHistory();
  const pending = new Set(git(['status', '--porcelain', '--untracked-files=all']).split('\n').filter(Boolean)
    .map((line) => line.slice(3).split(' -> ').pop()));
  for (const doc of docPaths) {
    const fields = readFrontMatter(doc);
    if (!fields) continue;
    if (fields.errors.length > 0) { for (const problem of fields.errors) fail(`${doc}: ${problem}`); continue; }
    let broken = false;
    for (const entry of fields.owns) {
      const { path, symbol } = splitOwns(entry);
      if (!existsSync(join(root, path))) { fail(`${doc}: owns ${path}, which does not exist`); broken = true; }
      else if (symbol && !symbolExists(path, symbol)) { fail(`${doc}: owns ${entry}, but no definition line names ${symbol}`); broken = true; }
    }
    if (broken) continue;
    const changed = fields.owns
      .map((entry) => [entry, lastChangeDate(entry, pending)])
      .filter(([, date]) => date !== null && date > fields.verified);
    if (changed.length === 0) continue;
    const message = `${doc}: verified ${fields.verified}, but changed since: ${changed.map(([entry, date]) => `${entry} (${date})`).join(', ')}`;
    if (strict) fail(message); else { warn(message); stale += 1; }
  }
}

if (errors > 0) {
  console.error(`check-docs: ${errors} problem${errors === 1 ? '' : 's'}. Fix: read the doc against its owned code, then change the doc or move verified.`);
  process.exit(1);
}
if (stale > 0) console.warn(`check-docs: ${stale} doc${stale === 1 ? '' : 's'} stale (report only until SEPTENA_DOCS_STRICT=1).`);
else console.log('check-docs: OK');
