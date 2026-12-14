// The task app's changelog. The house standard and the shared tool are in
// vendor/factory/ (github.com/michellzappa/factory, standards/changelog.md);
// changelog/config.json holds this repo's rules. This file adds only what is
// Septena's own and passes every other mode to the shared tool.
// septena.app/changelog runs it (../site/scripts/sync-changelog.mjs).
//
// Usage: node tools/changelog.mjs [--check | --require <base> | --behind | --json]
//                                     the shared tool (vendor/factory/changelog.mjs)
//        node tools/changelog.mjs --activity
//                                     commits per day as JSON (septena.app/changelog)
//        node tools/changelog.mjs --notes-since <YYYY-MM-DD|""> --platform <p> [--plain] [--max <chars>]
//                                     release notes: the updates for one platform after a day
//                                     (the day of the previous release tag). Exit 1 when there is none.
// Node built-ins only.

import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readUpdates, releaseNotes, splitBody } from '../vendor/factory/changelog.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SHARED = join(ROOT, 'vendor', 'factory', 'changelog.mjs');

// Development activity: commit counts from git, no subjects (the page is public
// and subjects carry internal names). Merges are left out.

const ACTIVITY_DAYS = 112; // 16 weeks
const TYPE_RE = /^(feat|fix|polish|docs)(\(|:|!)/;

function gitLog(args) {
  return execFileSync('git', ['log', '--no-merges', ...args], { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);
}

/** One commit type: feat, fix, polish, docs, or other. */
export function commitType(subject) {
  const m = TYPE_RE.exec(subject);
  if (m) return m[1];
  if (/^[A-Z]{1,3}\d+:/.test(subject)) return 'feat'; // factory phase commits ("ST1: ...")
  return 'other';
}

export function activity(now = new Date()) {
  const start = new Date(now);
  start.setUTCDate(start.getUTCDate() - (ACTIVITY_DAYS - 1));
  const from = start.toISOString().slice(0, 10);
  const byDay = new Map();
  for (const line of gitLog([`--since=${from}T00:00:00`, '--format=%ad%x09%s', '--date=short'])) {
    const [date, subject = ''] = line.split('\t');
    if (date < from) continue;
    const day = byDay.get(date) ?? { feat: 0, fix: 0, polish: 0, docs: 0, other: 0 };
    day[commitType(subject)] += 1;
    byDay.set(date, day);
  }
  const days = [];
  for (let d = new Date(`${from}T00:00:00Z`); days.length < ACTIVITY_DAYS; d.setUTCDate(d.getUTCDate() + 1)) {
    const date = d.toISOString().slice(0, 10);
    const c = byDay.get(date) ?? { feat: 0, fix: 0, polish: 0, docs: 0, other: 0 };
    days.push({ date, total: c.feat + c.fix + c.polish + c.docs + c.other, ...c });
  }
  const last = execFileSync('git', ['log', '-1', '--format=%cI'], { cwd: ROOT, encoding: 'utf8' }).trim();
  const commits = Number(execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim());
  return { generatedAt: now.toISOString(), lastCommitAt: last || null, commits, days };
}

/**
 * Release notes for one platform: the updates dated after `since` (empty: all), grouped by kind.
 * Septena has no version field (changelog/config.json "version": "none"): each platform's
 * release tag gives the day. With `max`, the notes drop details, then the oldest rows, to fit.
 */
export function notesSince(updates, since, platform, { plain = false, max = Infinity, version } = {}) {
  // On a release tag the cut has stamped the release's updates with its
  // version: those are the notes. The day alone misses them when two releases
  // fall on one day. Before a cut, the updates are unstamped: then the day
  // picks them.
  const chosen = updates
    .filter((u) => u.platforms?.includes(platform))
    .filter((u) => (u.version ? u.version === version : !since || u.date > since))
    .map((u) => ({ ...u, version: undefined }));
  let notes = releaseNotes(chosen, 'next', { plain });
  if (notes.length <= max) return notes;
  const short = chosen.map((u) => ({ ...u, body: `**${splitBody(u.body).headline}**` }));
  notes = releaseNotes(short, 'next', { plain });
  const lines = notes.split('\n');
  while (lines.join('\n').length > max && lines.length > 1) lines.pop();
  return lines.join('\n').trim();
}

function option(argv, name) {
  const at = argv.indexOf(name);
  return at === -1 ? undefined : argv[at + 1];
}

function main(argv) {
  if (argv.includes('--activity')) {
    console.log(JSON.stringify(activity(), null, 2));
    return;
  }
  if (argv.includes('--notes-since')) {
    const since = option(argv, '--notes-since') ?? '';
    const platform = option(argv, '--platform');
    if (!platform) throw new Error('--notes-since needs --platform <ios|mac|android|...>');
    const updates = readUpdates(ROOT);
    const broken = updates.filter((u) => u.error);
    if (broken.length) throw new Error(broken.map((u) => u.error).join('\n'));
    const max = Number(option(argv, '--max') ?? Infinity);
    const version = readFileSync(join(ROOT, 'VERSION'), 'utf8').trim();
    const notes = notesSince(updates, since, platform, { plain: argv.includes('--plain'), max, version });
    if (!notes) {
      console.error(`changelog: no ${platform} update after ${since || 'the start'}. A release needs at least one.`);
      process.exitCode = 1;
      return;
    }
    console.log(notes);
    return;
  }
  const run = spawnSync(process.execPath, [SHARED, ...argv], { cwd: ROOT, stdio: 'inherit' });
  process.exitCode = run.status ?? 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
