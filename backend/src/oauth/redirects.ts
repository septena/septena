// Redirect-URI policy, shared by /oauth/register (at registration time)
// and /oauth/authorize (defense in depth — also rejects clients that were
// registered before this validation existed).
//
// This gateway fronts one person's task data, so client origins are
// PINNED (fail closed): only the hosted callbacks of the AI assistants
// below and loopback (local MCP clients like Claude Code, which listen on
// a random localhost port) may receive auth codes. Every entry comes from
// the vendor's own docs; the source URL and the date it was read sit next
// to the entry. Add an entry here before pointing any new MCP client at
// the gateway. Only https is allowed off loopback; no custom URI scheme is
// allowed unless an exact scheme + host + path entry names it.

/// One allowed callback. `path` matches the URL path exactly; `pathPrefix`
/// matches a path that starts with it (for vendors that put a per-app id
/// in the path). A rule with neither allows any path on the host.
interface RedirectRule {
  protocol: string;
  host: string;
  path?: string;
  pathPrefix?: string;
}

const PINNED_REDIRECTS: readonly RedirectRule[] = [
  // Claude: https://claude.ai/api/mcp/auth_callback and the claude.com twin.
  { protocol: "https:", host: "claude.ai" },
  { protocol: "https:", host: "claude.com" },
  // ChatGPT: https://chatgpt.com/connector_platform_oauth_redirect
  { protocol: "https:", host: "chatgpt.com" },

  // Perplexity custom remote connectors.
  // https://www.perplexity.ai/help-center/en/articles/13915507-adding-custom-remote-connectors (read 2026-12-08)
  { protocol: "https:", host: "www.perplexity.ai", path: "/rest/connections/oauth_callback" },
  { protocol: "https:", host: "enterprise.perplexity.ai", path: "/rest/connections/oauth_callback" },

  // Gemini app connected apps: Google's OAuth redirect hosts, /r/<project id> and /a/<id>.
  // https://developers.google.com/connected-apps/mcp/oauth (read 2026-12-08)
  { protocol: "https:", host: "oauth-redirect.googleusercontent.com", pathPrefix: "/r/" },
  { protocol: "https:", host: "oauth-redirect.googleusercontent.com", pathPrefix: "/a/" },
  { protocol: "https:", host: "oauth-redirect-sandbox.googleusercontent.com", pathPrefix: "/r/" },
  { protocol: "https:", host: "oauth-redirect-sandbox.googleusercontent.com", pathPrefix: "/a/" },
  { protocol: "https:", host: "oauth-redirect-test.googleusercontent.com", pathPrefix: "/r/" },
  { protocol: "https:", host: "oauth-redirect-test.googleusercontent.com", pathPrefix: "/a/" },

  // Cursor web and agents (desktop uses http://localhost:8787/callback, covered by loopback).
  // https://cursor.com/docs/context/mcp, now served at https://docs.grok.com/build/agents-window/mcp (read 2026-12-08)
  { protocol: "https:", host: "www.cursor.com", path: "/agents/mcp/oauth/callback" },

  // VS Code (its loopback http://127.0.0.1:33418/ is covered by loopback).
  // https://code.visualstudio.com/api/extension-guides/ai/mcp (read 2026-12-08)
  { protocol: "https:", host: "vscode.dev", path: "/redirect" },
];

const MAX_REDIRECT_URI_LENGTH = 512;

function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

function matchesRule(u: URL, rule: RedirectRule): boolean {
  if (u.protocol !== rule.protocol || u.hostname !== rule.host || u.port !== "") return false;
  if (rule.path !== undefined) return u.pathname === rule.path;
  if (rule.pathPrefix !== undefined) {
    return u.pathname.startsWith(rule.pathPrefix) && u.pathname.length > rule.pathPrefix.length;
  }
  return true;
}

/// Returns null when the URI is acceptable, else a human-readable reason.
export function validateRedirectUri(uri: string): string | null {
  if (uri.length > MAX_REDIRECT_URI_LENGTH) return "redirect_uri too long";
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return "redirect_uri must be an absolute URL";
  }
  if (u.hash) return "redirect_uri must not contain a fragment";
  if (u.username || u.password) return "redirect_uri must not contain credentials";
  const loopback = isLoopback(u.hostname);
  if (u.protocol === "http:") {
    if (!loopback) return "http redirect_uri is only allowed on localhost";
    return null;
  }
  if (loopback && u.protocol === "https:") return null;
  if (!PINNED_REDIRECTS.some((rule) => matchesRule(u, rule))) {
    if (u.protocol !== "https:") return "redirect_uri must use https";
    return `redirect_uri "${u.origin}${u.pathname}" is not a known MCP client callback`;
  }
  return null;
}
