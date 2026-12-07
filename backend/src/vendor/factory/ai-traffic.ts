// Shared AI crawler and AI-referral matchers (standards/aeo.md §3).
// Used by Workers (aggregate D1 counts) and browser referral trackers.
//
// Runtime: Web Crypto and standard JS only. No imports, erasable TS only.
// Vendored into app repos by tools/sync.mjs. Do not edit a vendored copy.

/** Ordered most-specific first so e.g. OAI-SearchBot matches before GPTBot. */
export const AI_CRAWLERS: readonly (readonly [string, string])[] = [
  ['oai-searchbot', 'OAI-SearchBot'],
  ['chatgpt-user', 'ChatGPT-User'],
  ['gptbot', 'GPTBot'],
  ['claude-searchbot', 'Claude-SearchBot'],
  ['claude-user', 'Claude-User'],
  ['claudebot', 'ClaudeBot'],
  ['anthropic-ai', 'anthropic-ai'],
  ['perplexity-user', 'Perplexity-User'],
  ['perplexitybot', 'PerplexityBot'],
  ['google-extended', 'Google-Extended'],
  ['applebot-extended', 'Applebot-Extended'],
  ['meta-externalagent', 'Meta-ExternalAgent'],
  ['cohere-ai', 'cohere-ai'],
  ['bytespider', 'Bytespider'],
  ['ccbot', 'CCBot'],
];

/** Canonical AI assistant referral identifiers. */
export const AI_REFERRAL_IDS: ReadonlySet<string> = new Set([
  'chatgpt',
  'claude',
  'perplexity',
  'gemini',
  'copilot',
  'grok',
  'mistral',
  'phind',
  'you',
  'poe',
  'kagi',
]);

const UTM_SOURCE_MAP: Readonly<Record<string, string>> = {
  'chatgpt.com': 'chatgpt',
  chatgpt: 'chatgpt',
  'openai.com': 'chatgpt',
  'claude.ai': 'claude',
  claude: 'claude',
  'perplexity.ai': 'perplexity',
  perplexity: 'perplexity',
  'gemini.google.com': 'gemini',
  gemini: 'gemini',
  'copilot.microsoft.com': 'copilot',
  copilot: 'copilot',
  'grok.com': 'grok',
  grok: 'grok',
  'mistral.ai': 'mistral',
  mistral: 'mistral',
  'phind.com': 'phind',
  phind: 'phind',
  'you.com': 'you',
  you: 'you',
  'poe.com': 'poe',
  poe: 'poe',
  'kagi.com': 'kagi',
  kagi: 'kagi',
};

const REFERER_HOSTS: readonly (readonly [string, string])[] = [
  ['chatgpt.com', 'chatgpt'],
  ['chat.openai.com', 'chatgpt'],
  ['claude.ai', 'claude'],
  ['perplexity.ai', 'perplexity'],
  ['gemini.google.com', 'gemini'],
  ['bard.google.com', 'gemini'],
  ['copilot.microsoft.com', 'copilot'],
  ['grok.com', 'grok'],
  ['x.ai', 'grok'],
  ['mistral.ai', 'mistral'],
  ['phind.com', 'phind'],
  ['you.com', 'you'],
  ['poe.com', 'poe'],
  ['kagi.com', 'kagi'],
];

const DEFAULT_EXCLUDED_PREFIXES: readonly string[] = ['/api/', '/_next/', '/scenes/', '/og/'];
const TRACKED_TEXT_EXT = /\.(md|txt|xml|json)$/i;
const ASSET_EXT = /\.[a-z0-9]{1,8}$/i;

/** Returns the canonical crawler name for a recognized AI crawler User-Agent, or null. */
export function matchAiCrawler(userAgent: string | null | undefined): string | null {
  if (typeof userAgent !== 'string' || !userAgent) return null;
  const ua = userAgent.toLowerCase();
  for (const [needle, label] of AI_CRAWLERS) {
    if (ua.includes(needle)) return label;
  }
  return null;
}

/** Returns the short AI-assistant ID for a referral (utm_source takes precedence over Referer), or null. */
export function matchAiReferral(referer: string | null | undefined, utmSource?: string | null): string | null {
  if (typeof utmSource === 'string') {
    const utm = utmSource.trim().toLowerCase();
    const mapped = utm ? UTM_SOURCE_MAP[utm] : undefined;
    if (mapped) return mapped;
  }
  if (typeof referer !== 'string' || !referer) return null;
  let host = '';
  try {
    host = new URL(referer).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (!host) return null;
  for (const [domain, id] of REFERER_HOSTS) {
    if (host === domain || host.endsWith(`.${domain}`)) return id;
  }
  return null;
}

/** Whether a request pathname is a page, Markdown twin, or crawler index worth counting. */
export function isTrackedAiPath(
  pathname: string | null | undefined,
  options?: { excludePrefixes?: readonly string[] },
): boolean {
  if (typeof pathname !== 'string' || !pathname) return false;
  const prefixes = options?.excludePrefixes ?? DEFAULT_EXCLUDED_PREFIXES;
  for (const prefix of prefixes) {
    if (pathname.startsWith(prefix)) return false;
  }
  if (TRACKED_TEXT_EXT.test(pathname)) return true;
  if (ASSET_EXT.test(pathname)) return false;
  return true;
}

/** Strips trailing slashes from non-root paths so `/` and `/ai/` normalize consistently. */
export function normalizeAiPath(pathname: string): string {
  if (!pathname || pathname === '/') return '/';
  const trimmed = pathname.replace(/\/+$/, '');
  return trimmed || '/';
}
