// The house version tool (standards/versioning.md). Vendored into every app
// repo as vendor/factory/version.mjs. Node built-ins only.
//
// The version is MAJOR.MINOR.PATCH in the one-line VERSION file at the repo
// root. Minor and patch are one digit each; a release is one step of the
// odometer: 1.0.9 -> 1.1.0, 1.9.9 -> 2.0.0. The build number is
// `git rev-list --count HEAD`; a shallow clone is refused.
//
// Usage (run anywhere inside the repo):
//   version.mjs                      print X.Y.Z+N
//   version.mjs --json               {"version":"X.Y.Z","build":N}
//   version.mjs --next               the next odometer step
//   version.mjs --check [X.Y.Z]      VERSION is well formed; with X.Y.Z, it is
//                                    well formed and higher than VERSION
//   version.mjs --xcconfig <path>    write MARKETING_VERSION and
//                                    CURRENT_PROJECT_VERSION (gitignored file)
//   version.mjs --gradle             print versionName=… and versionCode=…
//   version.mjs --env                print VERSION=… BUILD_NUMBER=… for `eval`
//   version.mjs --green <sha>        exit 0 when every required check on the
//                                    commit concluded success (release.json
//                                    "requiredChecks"), 1 when not

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const FORMAT = /^(0|[1-9]\d*)\.(\d)\.(\d)$/;

/** True when `v` is MAJOR.MINOR.PATCH with one-digit minor and patch. */
export function valid(v) {
  return FORMAT.test(v);
}

function parts(v) {
  const m = FORMAT.exec(v);
  if (!m) throw new Error(`version: "${v}" is not MAJOR.MINOR.PATCH with one-digit minor and patch`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** The next odometer step. */
export function next(v) {
  let [major, minor, patch] = parts(v);
  patch += 1;
  if (patch === 10) { patch = 0; minor += 1; }
  if (minor === 10) { minor = 0; major += 1; }
  return `${major}.${minor}.${patch}`;
}

/** -1, 0 or 1. */
export function compare(a, b) {
  const pa = parts(a), pb = parts(b);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  return 0;
}

/**
 * Judge a check-runs payload against the required check names. Green only
 * when the newest run of every required check finished with `success`. A
 * missing or running check is not green. (From Starlings check-release-green.)
 */
export function judgeChecks(payload, names) {
  if (!names?.length) return { ok: false, reason: 'release.json names no requiredChecks' };
  const runs = Array.isArray(payload?.check_runs) ? payload.check_runs : [];
  for (const name of names) {
    const matches = runs.filter((r) => r?.name === name);
    if (!matches.length) return { ok: false, reason: `no "${name}" check has reported on this commit yet` };
    const latest = matches.reduce((best, r) => (Date.parse(r.started_at ?? 0) >= Date.parse(best.started_at ?? 0) ? r : best));
    if (latest.status !== 'completed') return { ok: false, reason: `"${name}" is still ${latest.status ?? 'running'}` };
    if (latest.conclusion !== 'success') return { ok: false, reason: `"${name}" concluded ${latest.conclusion ?? 'with no result'}` };
  }
  return { ok: true, reason: `${names.map((n) => `"${n}"`).join(', ')} concluded success` };
}

// --- repo access ---------------------------------------------------------------

const git = (root, args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();

export function repoRoot(cwd = process.cwd()) {
  return git(cwd, ['rev-parse', '--show-toplevel']);
}

export function readVersion(root) {
  const file = join(root, 'VERSION');
  if (!existsSync(file)) throw new Error(`version: no VERSION file at ${root}`);
  const v = readFileSync(file, 'utf8').trim();
  parts(v);
  return v;
}

export function buildNumber(root) {
  if (git(root, ['rev-parse', '--is-shallow-repository']) === 'true') {
    throw new Error('version: shallow clone; the build number would be wrong. Check out with fetch-depth: 0 or run git fetch --unshallow');
  }
  return Number(git(root, ['rev-list', '--count', 'HEAD']));
}

function githubRepo(root) {
  const url = git(root, ['remote', 'get-url', 'origin']);
  const m = /github\.com[:/]([^/]+\/[^/.]+?)(\.git)?$/.exec(url);
  if (!m) throw new Error(`version: origin ${url} is not a GitHub repo`);
  return m[1];
}

function main(argv) {
  const root = repoRoot();
  const [flag, arg] = argv;
  if (flag === '--green') {
    if (!arg) throw new Error('usage: version.mjs --green <sha>');
    const cfgFile = join(root, 'release.json');
    const names = existsSync(cfgFile) ? JSON.parse(readFileSync(cfgFile, 'utf8')).requiredChecks : undefined;
    let verdict;
    try {
      const raw = execFileSync('gh', ['api', `repos/${githubRepo(root)}/commits/${arg}/check-runs`, '--paginate', '--jq', '.check_runs[]'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
      verdict = judgeChecks({ check_runs: raw.split('\n').filter(Boolean).map((l) => JSON.parse(l)) }, names);
    } catch (e) {
      verdict = { ok: false, reason: `could not read the checks: ${e instanceof Error ? e.message : e}` };
    }
    console.log(verdict.ok ? `green: ${verdict.reason}` : `not green: ${verdict.reason}`);
    process.exitCode = verdict.ok ? 0 : 1;
    return;
  }
  const version = readVersion(root);
  if (flag === '--check') {
    if (arg && compare(arg, version) <= 0) throw new Error(`version: ${arg} is not higher than ${version}`);
    console.log(`version: ${arg ?? version} ok`);
    return;
  }
  if (flag === '--next') return console.log(next(version));
  const build = buildNumber(root);
  switch (flag) {
    case undefined: return console.log(`${version}+${build}`);
    case '--json': return console.log(JSON.stringify({ version, build }));
    case '--env': return console.log(`VERSION=${version}\nBUILD_NUMBER=${build}`);
    case '--gradle': return console.log(`versionName=${version}\nversionCode=${build}`);
    case '--xcconfig': {
      if (!arg) throw new Error('usage: version.mjs --xcconfig <path>');
      const out = resolve(root, arg);
      writeFileSync(out, `// Generated by vendor/factory/version.mjs. Gitignored. Do not edit.\nMARKETING_VERSION = ${version}\nCURRENT_PROJECT_VERSION = ${build}\n`);
      return console.log(`version: wrote ${version} (${build}) to ${arg}`);
    }
    default: throw new Error(`version: unknown flag ${flag}`);
  }
}

// realpath both sides: on macOS /tmp and /var are links to /private, and Node
// resolves import.meta.url through them, so a plain compare never matches there.
if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }
}
