// Live site and AI-agent access check (standards/site.md §12-13, standards/aeo.md §2).
// Exercises the production origin from outside Cloudflare without cookies or JS.
//
// Usage: node vendor/factory/site-check.mjs <origin> [options]
//   --config <path>          JSON file with any options below
//   --twin-style <style>     suffix (<path>.md, default) or index (<path>/index.md)
//   --core <paths>           Comma-separated paths required in sitemap.xml (default: /)
//   --direct <paths>         Comma-separated noindex direct-link paths (e.g. /promo)
//   --no-twins               Skip Markdown twin and Accept: text/markdown checks
//   --no-llms                Skip /llms.txt and /llms-full.txt checks
//   --agents <list>          Comma-separated robot names to check in robots.txt
//   --tries <n>              Retries per page for edge propagation (default: 3)
//   --delay-ms <ms>          Delay between retries in ms (default: 15000)
//   --timeout-ms <ms>        Per-request timeout in ms (default: 15000)
//   --concurrency <n>        Parallel page checks (default: 5)
//   --issue-repo <owner/repo> Apply the one-issue rule (standards/site.md §12) via gh
//   --issue-label <label>    Label for a new incident issue (default: ready-for-agent)
//   --run-url <url>          CI workflow run URL included in issue comments
//
// Node built-ins only. Vendored into app repos by tools/sync.mjs.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const TEXT_RE = /^text\/plain\b/i;
const MARKDOWN_RE = /^text\/markdown\b/i;
const HTML_RE = /^text\/html\b/i;
const XML_RE = /^(?:application|text)\/xml\b/i;

export const DEFAULT_SEARCH_AGENT = 'Mozilla/5.0 (compatible; OAI-SearchBot/1.4; +https://openai.com/searchbot)';
export const DEFAULT_FETCH_AGENT = 'Mozilla/5.0 (compatible; ChatGPT-User/1.0; +https://openai.com/bot)';
export const DEFAULT_AGENTS = [
  'oai-searchbot',
  'chatgpt-user',
  'claude-searchbot',
  'claude-user',
  'perplexitybot',
  'google-extended',
];
export const INCIDENT_TITLE = 'Site live check fails';
const DAY_MS = 24 * 60 * 60 * 1000;

const escapeRegex = (part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Normalizes a pathname and returns its Markdown twin path for `suffix` or `index` style. */
export function twinPath(pathname, style = 'suffix') {
  const clean = pathname === '/' ? '/' : `/${pathname.replace(/^\/+|\/+$/g, '')}`;
  if (clean === '/') return '/index.md';
  return style === 'index' ? `${clean}/index.md` : `${clean}.md`;
}

/** Parses robots.txt rules applicable to `agent`, sorted by longest pattern then Allow. */
export function robotRules(body, agent) {
  const groups = [];
  let group;
  for (const line of body.split('\n')) {
    const [, name, value] = /^\s*([^:]+):\s*([^#]*?)\s*(?:#.*)?$/.exec(line) ?? [];
    switch (name?.toLowerCase().trim()) {
      case 'user-agent':
        if (!group || group.hasRules) {
          group = { agents: [], rules: [], hasRules: false };
          groups.push(group);
        }
        group.agents.push(value.toLowerCase());
        break;
      case 'allow':
      case 'disallow': {
        if (!group) break;
        group.hasRules = true;
        if (!value) break;
        const end = value.endsWith('$');
        const pattern = end ? value.slice(0, -1) : value;
        const match = new RegExp(`^${pattern.split('*').map(escapeRegex).join('.*')}${end ? '$' : ''}`);
        group.rules.push({ match, length: value.length, allow: name.toLowerCase().trim() === 'allow' });
        break;
      }
    }
  }
  const lower = agent.toLowerCase();
  const specific = groups.filter((g) => g.agents.includes(lower));
  const applicable = specific.length ? specific : groups.filter((g) => g.agents.includes('*'));
  return applicable
    .flatMap((g) => g.rules)
    .sort((a, b) => b.length - a.length || Number(b.allow) - Number(a.allow));
}

function defaultIo() {
  return {
    fetch: (url, init) => globalThis.fetch(url, init),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}

/** Runs all live site and AI-agent checks against `options.origin`. */
export async function runSiteCheck(options, io = defaultIo()) {
  const origin = options.origin;
  if (!origin) throw new Error('origin is required');
  const twinStyle = options.twinStyle ?? 'suffix';
  const core = options.core ?? ['/'];
  const direct = options.direct ?? [];
  const twins = options.twins !== false;
  const llms = options.llms !== false;
  const tries = options.tries ?? 3;
  const delayMs = options.delayMs ?? 15_000;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const concurrency = options.concurrency ?? 5;
  const agents = options.agents ?? DEFAULT_AGENTS;
  const searchAgent = options.searchAgent ?? DEFAULT_SEARCH_AGENT;
  const fetchAgent = options.fetchAgent ?? DEFAULT_FETCH_AGENT;

  async function get(path, type, headers = {}) {
    const url = new URL(path, origin);
    const label = `${path} (${headers.accept ?? 'default Accept'})`;
    const response = await io.fetch(url.href, { headers, signal: AbortSignal.timeout(timeoutMs) }).catch((error) => {
      throw new Error(`${label}: ${error?.cause?.code ?? error?.message ?? String(error)}`);
    });
    const ray = response.headers.get('cf-ray');
    const location = ray ? ` (CF-Ray ${ray})` : '';
    assert.ok(!response.headers.has('cf-mitigated'), `${label} was challenged by Cloudflare${location}`);
    assert.equal(response.status, 200, `${label} returned ${response.status}${location}`);
    assert.match(response.headers.get('content-type') ?? '', type, `${label} returned the wrong content type`);
    const body = await response.text();
    assert.ok(body.trim(), `${label} returned an empty body`);
    return { body, headers: response.headers };
  }

  async function checkPage(path) {
    const twin = twinPath(path, twinStyle);
    const page = await get(path, HTML_RE, { accept: 'text/html', 'user-agent': searchAgent });
    assert.match(page.body, /<main[\s>]/i, `${path} has no main content in its initial HTML`);
    if (!twins) return;
    const twinAbs = new URL(twin, origin).href;
    const hasTwinLink =
      page.body.includes(`<link rel="alternate" type="text/markdown" href="${twin}">`) ||
      page.body.includes(`<link rel="alternate" type="text/markdown" href="${twinAbs}">`);
    assert.ok(hasTwinLink, `${path} does not advertise ${twin}`);
    assert.match(page.headers.get('vary') ?? '', /\bAccept\b/i, `${path} HTML is missing Vary: Accept`);
    const negotiated = await get(path, MARKDOWN_RE, { accept: 'text/markdown', 'user-agent': fetchAgent });
    const directRes = await get(twin, MARKDOWN_RE);
    assert.equal(negotiated.body === directRes.body, true, `${path} and ${twin} served different Markdown`);
    assert.match(negotiated.headers.get('vary') ?? '', /\bAccept\b/i, `${path} Markdown is missing Vary: Accept`);
    if (direct.includes(path)) {
      for (const res of [negotiated, directRes]) {
        assert.match(res.headers.get('x-robots-tag') ?? '', /\bnoindex\b/i, `${path} Markdown is missing noindex`);
      }
    }
  }

  async function checkPageSettled(path) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await checkPage(path);
      } catch (error) {
        if (attempt >= tries) throw error;
        if (delayMs > 0) await io.sleep(delayMs);
      }
    }
  }

  const problems = [];
  async function check(label, fn) {
    try {
      return await fn();
    } catch (error) {
      problems.push(`${label}: ${error?.message ?? String(error)}`);
      return null;
    }
  }

  const topChecks = [
    check('robots.txt', async () => {
      const { body } = await get('/robots.txt', TEXT_RE, { 'user-agent': searchAgent });
      if (!/^Sitemap:\s*.*\/sitemap\.xml\s*$/im.test(body)) problems.push('robots.txt: Missing sitemap URL');
      if (llms && !/\/llms\.txt\b/.test(body)) problems.push('robots.txt: Missing agent index URL');
      return body;
    }),
    check('sitemap.xml', async () => {
      const { body } = await get('/sitemap.xml', XML_RE);
      const entries = new Set([...body.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, u]) => new URL(u).pathname));
      for (const path of core) {
        if (!entries.has(path)) problems.push(`sitemap.xml: Missing core page ${path}`);
      }
      for (const path of direct) {
        if (entries.has(path)) problems.push(`sitemap.xml: ${path} appeared in the sitemap`);
      }
      return entries;
    }),
  ];
  if (llms) {
    for (const path of ['/llms.txt', '/llms-full.txt']) {
      topChecks.push(
        check(path, async () => {
          const { body } = await get(path, TEXT_RE);
          assert.match(body, /^# /m, 'Missing a Markdown title');
        }),
      );
    }
  }

  const [robots, paths] = await Promise.all(topChecks);
  const pages = paths ?? new Set(core);
  for (const path of direct) pages.add(path);

  if (robots) {
    const protectedPaths = ['/robots.txt', '/sitemap.xml', ...(llms ? ['/llms.txt', '/llms-full.txt'] : []), ...pages];
    if (twins) protectedPaths.push(...[...pages].map((p) => twinPath(p, twinStyle)));
    for (const agent of agents) {
      const rules = robotRules(robots, agent);
      for (const path of protectedPaths) {
        if (rules.find((r) => r.match.test(path))?.allow === false) {
          problems.push(`robots.txt disallows ${path} for ${agent}`);
        }
      }
    }
  }

  const queue = [...pages];
  const workers = Math.max(1, Math.min(concurrency, queue.length || 1));
  await Promise.all(
    Array.from({ length: workers }, async () => {
      for (let path = queue.shift(); path; path = queue.shift()) {
        await check(path, () => checkPageSettled(path));
      }
    }),
  );

  problems.sort();
  return { ok: problems.length === 0, problems, checkedPages: pages.size };
}

function defaultGh(args) {
  return execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
}

/**
 * Applies the one-issue-per-incident rule (standards/site.md §12, alerts.md §2).
 * Returns `{ action, exitCode, detail }`.
 */
export function applyIssueRule({ repo, label = 'ready-for-agent', runUrl = '', origin, ok, problems, now = Date.now(), gh = defaultGh }) {
  const raw = gh([
    'issue', 'list', '-R', repo, '--state', 'open',
    '--search', `"${INCIDENT_TITLE}" in:title`,
    '--json', 'number,title,createdAt,url,comments',
  ]);
  const open = JSON.parse(raw).find((i) => i.title === INCIDENT_TITLE);
  const runLine = runUrl ? `\n\nRun: ${runUrl}` : '';

  if (ok) {
    if (!open) return { action: 'none', exitCode: 0, detail: '' };
    const msg = `Recovered at ${origin}.${runLine}`;
    gh(['issue', 'close', String(open.number), '-R', repo, '--comment', msg]);
    return { action: 'closed', exitCode: 0, detail: `Closed ${open.url} (Recovered).` };
  }

  const body = `Live site check failed at ${origin}:\n\n${problems.map((p) => `- ${p}`).join('\n')}${runLine}`;
  if (!open) {
    const args = ['issue', 'create', '-R', repo, '--title', INCIDENT_TITLE, '--body', body];
    if (label) args.push('--label', label);
    const url = gh(args).trim();
    return { action: 'opened', exitCode: 1, detail: `Opened ${url}` };
  }

  const timestamps = [open.createdAt, ...(open.comments ?? []).map((c) => c.createdAt)]
    .map((s) => Date.parse(s))
    .filter((n) => !Number.isNaN(n));
  const lastMs = timestamps.length ? Math.max(...timestamps) : 0;
  if (now - lastMs >= DAY_MS) {
    gh(['issue', 'comment', String(open.number), '-R', repo, '--body', body]);
    return { action: 'commented', exitCode: 0, detail: `Warning: incident still open (${open.url}); posted daily update.` };
  }
  return { action: 'suppressed', exitCode: 0, detail: `Warning: incident already open (${open.url}); skipped duplicate daily update.` };
}

function parseList(value) {
  return value.split(',').map((s) => s.trim()).filter(Boolean);
}

export function parseArgs(argv) {
  const opts = {};
  let configPath = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`missing value for ${a}`);
      return argv[++i];
    };
    if (!a.startsWith('-')) {
      if (opts.origin) throw new Error(`unexpected argument: ${a}`);
      opts.origin = a;
    } else if (a === '--config') configPath = next();
    else if (a === '--twin-style') opts.twinStyle = next();
    else if (a === '--core') opts.core = parseList(next());
    else if (a === '--direct') opts.direct = parseList(next());
    else if (a === '--agents') opts.agents = parseList(next());
    else if (a === '--no-twins') opts.twins = false;
    else if (a === '--no-llms') opts.llms = false;
    else if (a === '--tries') opts.tries = Number(next());
    else if (a === '--delay-ms') opts.delayMs = Number(next());
    else if (a === '--timeout-ms') opts.timeoutMs = Number(next());
    else if (a === '--concurrency') opts.concurrency = Number(next());
    else if (a === '--issue-repo') opts.issueRepo = next();
    else if (a === '--issue-label') opts.issueLabel = next();
    else if (a === '--run-url') opts.runUrl = next();
    else throw new Error(`unknown option: ${a}`);
  }
  const fileConfig = configPath ? JSON.parse(readFileSync(configPath, 'utf8')) : {};
  return { ...fileConfig, ...opts };
}

async function main(argv) {
  let opts;
  try {
    opts = parseArgs(argv);
    if (!opts.origin) throw new Error('origin is required');
  } catch (error) {
    console.error(`site-check: ${error.message}`);
    console.error('usage: site-check.mjs <origin> [--config <json>] [--twin-style suffix|index] [--core /] [--direct /promo] [--no-twins] [--no-llms] [--issue-repo owner/repo]');
    process.exit(2);
  }

  const res = await runSiteCheck(opts);
  if (opts.issueRepo) {
    const issueOutcome = applyIssueRule({
      repo: opts.issueRepo,
      label: opts.issueLabel ?? 'ready-for-agent',
      runUrl: opts.runUrl ?? '',
      origin: opts.origin,
      ok: res.ok,
      problems: res.problems,
    });
    if (res.ok) {
      console.log(`site-check: ok (${res.checkedPages} pages at ${opts.origin}).${issueOutcome.detail ? ` ${issueOutcome.detail}` : ''}`);
    } else {
      console.error(res.problems.join('\n'));
      console.error(issueOutcome.detail);
      process.exitCode = issueOutcome.exitCode;
    }
    return;
  }

  if (res.ok) {
    console.log(`site-check: ok (${res.checkedPages} pages at ${opts.origin}).`);
  } else {
    console.error(res.problems.join('\n'));
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
