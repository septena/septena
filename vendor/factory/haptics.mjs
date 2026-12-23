// The house haptics check (standards/haptics.md). Vendored into every app
// repo as vendor/factory/haptics.mjs. Node built-ins only.
//
// Screens play haptics through the app's vocabulary files: any .swift, .kt
// or .java file with "Haptic" in its name (Haptics.swift, BipeHapticsPlayer.swift,
// SeptenaHaptics.kt). They hold named events such as tick, on, off, success.
// A raw platform haptic call outside that file is an error: it plays a feel
// with no name, and the platforms drift.
//
// Usage (run anywhere inside the repo):
//   haptics.mjs --check     exit 1 when a tracked .swift, .kt or .java file
//                           outside a vocabulary file calls a platform
//                           haptic API

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const SOURCE = /\.(swift|kt|java)$/;

/** The platform haptic APIs that only the vocabulary file may call. */
export const RAW = [
  ['UIImpactFeedbackGenerator', /\bUIImpactFeedbackGenerator\b/],
  ['UINotificationFeedbackGenerator', /\bUINotificationFeedbackGenerator\b/],
  ['UISelectionFeedbackGenerator', /\bUISelectionFeedbackGenerator\b/],
  ['UICanvasFeedbackGenerator', /\bUICanvasFeedbackGenerator\b/],
  ['sensoryFeedback', /\.sensoryFeedback\s*\(/],
  ['CHHapticEngine', /\bCHHapticEngine\b/],
  ['NSHapticFeedbackManager', /\bNSHapticFeedbackManager\b/],
  ['WKInterfaceDevice.play', /\bWKInterfaceDevice\b.*\.play\s*\(/],
  ['kSystemSoundID_Vibrate', /\bkSystemSoundID_Vibrate\b/],
  ['performHapticFeedback', /\bperformHapticFeedback\s*\(/],
  ['HapticFeedbackType', /\bHapticFeedbackType\./],
  ['HapticFeedbackConstants', /\bHapticFeedbackConstants\./],
  ['Vibrator', /\b(Vibrator|VibratorManager|VibrationEffect)\b/],
];

/** True for a file that holds the app's haptic events: "Haptic" in the file name. */
export function isVocabulary(path) {
  return SOURCE.test(path) && basename(path).includes('Haptic');
}

/** The raw haptic calls in one source text: [{ line, api }]. Comment lines are skipped, and so is a
 * line with `haptics-lint:allow <reason>` on it or on the line above (a ring, not UI feedback). */
export function findRaw(text) {
  const found = [];
  const lines = text.split('\n');
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (line.startsWith('//') || line.startsWith('*') || line.startsWith('/*') || line.startsWith('import ')) return;
    if (/haptics-lint:allow\s+\S/.test(raw) || /haptics-lint:allow\s+\S/.test(lines[i - 1] ?? '')) return;
    for (const [api, re] of RAW) if (re.test(line)) found.push({ line: i + 1, api });
  });
  return found;
}

/** Problems for a list of { path, text }: one line per raw call outside a vocabulary file. */
export function problems(files) {
  const out = [];
  for (const { path, text } of files) {
    if (isVocabulary(path)) continue;
    for (const { line, api } of findRaw(text)) {
      out.push(`${path}:${line}: ${api} outside the haptics vocabulary. Play a named event from the app's haptics vocabulary (standards/haptics.md).`);
    }
  }
  return out;
}

function main() {
  const args = process.argv.slice(2);
  if (!args.includes('--check')) {
    console.error('usage: haptics.mjs --check');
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
  const vocab = paths.filter(isVocabulary);
  if (paths.length && !vocab.length) {
    console.log('haptics: no raw calls, and no vocabulary file yet (a Haptics.swift or Haptics.kt). A mobile app needs one (standards/haptics.md §2).');
  } else {
    console.log(`haptics: ok${vocab.length ? ` (${vocab.join(', ')})` : ''}`);
  }
}

if (process.argv[1] && basename(process.argv[1]) === 'haptics.mjs') main();
