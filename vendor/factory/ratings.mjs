// The house rating prompts check (standards/ratings.md). Vendored into every
// app repo as vendor/factory/ratings.mjs. Node built-ins only.
//
// Screens request store ratings through the app's prompt file: any .swift, .kt
// or .java file with "RatingPrompt" or "ReviewPrompt" in its name. A raw
// platform review API call outside that file is an error, and deprecated
// SKStoreReviewController calls are refused everywhere.
//
// Usage (run anywhere inside the repo):
//   ratings.mjs --check     exit 1 when a tracked .swift, .kt or .java file
//                           violates standards/ratings.md

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const SOURCE = /\.(swift|kt|java)$/;

/** Deprecated APIs refused everywhere, even inside a prompt file. */
export const DEPRECATED = [
  ['SKStoreReviewController', /\bSKStoreReviewController\b/],
];

/** Platform review APIs that only a prompt file may call. */
export const RAW = [
  ['AppStore.requestReview', /\bAppStore\.requestReview\b/],
  ['@Environment(\\.requestReview)', /@Environment\(\s*\\\.requestReview\s*\)/],
  ['ReviewManagerFactory', /\bReviewManagerFactory\b/],
  ['launchReviewFlow', /\blaunchReviewFlow\s*\(/],
  ['requestReviewFlow', /\brequestReviewFlow\s*\(/],
];

/** True for a file that owns rating prompt pacing and native calls. */
export function isPromptFile(path) {
  const name = basename(path);
  return SOURCE.test(path) && (name.includes('RatingPrompt') || name.includes('ReviewPrompt'));
}

function isAllowed(lines, i) {
  return /ratings-lint:allow\s+\S/.test(lines[i]) || /ratings-lint:allow\s+\S/.test(lines[i - 1] ?? '');
}

function isSkippedLine(line) {
  return line.startsWith('//') || line.startsWith('*') || line.startsWith('/*') || line.startsWith('import ');
}

/** Find violations in one source text: [{ line, api, kind: 'deprecated' | 'raw' }]. */
export function findViolations(text, { promptFile = false } = {}) {
  const found = [];
  const lines = text.split('\n');
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (isSkippedLine(line) || isAllowed(lines, i)) return;
    for (const [api, re] of DEPRECATED) {
      if (re.test(line)) found.push({ line: i + 1, api, kind: 'deprecated' });
    }
    if (!promptFile) {
      for (const [api, re] of RAW) {
        if (re.test(line)) found.push({ line: i + 1, api, kind: 'raw' });
      }
    }
  });
  return found;
}

/** Problems for a list of { path, text }. */
export function problems(files) {
  const out = [];
  for (const { path, text } of files) {
    const promptFile = isPromptFile(path);
    for (const { line, api, kind } of findViolations(text, { promptFile })) {
      if (kind === 'deprecated') {
        out.push(`${path}:${line}: deprecated ${api}. Use StoreKit AppStore.requestReview(in:) or @Environment(\\.requestReview) inside a RatingPrompt file (standards/ratings.md §3).`);
      } else {
        out.push(`${path}:${line}: ${api} outside a RatingPrompt file. Trigger ratings through the app's RatingPrompt helper (standards/ratings.md §3).`);
      }
    }
  }
  return out;
}

function main() {
  const args = process.argv.slice(2);
  if (!args.includes('--check')) {
    console.error('usage: ratings.mjs --check');
    process.exit(2);
  }
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const paths = execFileSync('git', ['-C', root, 'ls-files'], { encoding: 'utf8' })
    .split('\n')
    .filter((p) => SOURCE.test(p) && !p.startsWith('vendor/'));
  const files = paths.map((path) => ({ path, text: readFileSync(join(root, path), 'utf8') }));
  const found = problems(files);
  if (found.length) {
    for (const p of found) console.error(p);
    process.exit(1);
  }
  const promptFiles = paths.filter(isPromptFile);
  if (paths.length && !promptFiles.length) {
    console.log('ratings: no raw calls, and no RatingPrompt file yet (RatingPrompt.swift or RatingPrompt.kt). A store app needs one (standards/ratings.md §3).');
  } else {
    console.log(`ratings: ok${promptFiles.length ? ` (${promptFiles.join(', ')})` : ''}`);
  }
}

if (process.argv[1] && basename(process.argv[1]) === 'ratings.mjs') main();
