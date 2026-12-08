import { describe, it } from "node:test";
import assert from "node:assert/strict";

// The pinned OAuth redirect policy (src/oauth/redirects.ts): every vendor
// callback is accepted, look-alikes, unknown schemes and near-miss paths fail.

const { validateRedirectUri } = await import("../src/oauth/redirects.ts");

const ACCEPTED = [
  "https://claude.ai/api/mcp/auth_callback",
  "https://claude.com/api/mcp/auth_callback",
  "https://chatgpt.com/connector_platform_oauth_redirect",
  "https://www.perplexity.ai/rest/connections/oauth_callback",
  "https://enterprise.perplexity.ai/rest/connections/oauth_callback",
  "https://oauth-redirect.googleusercontent.com/r/my-project-123",
  "https://oauth-redirect.googleusercontent.com/a/my-app",
  "https://oauth-redirect-sandbox.googleusercontent.com/r/my-project-123",
  "https://oauth-redirect-sandbox.googleusercontent.com/a/my-app",
  "https://oauth-redirect-test.googleusercontent.com/r/my-project-123",
  "https://oauth-redirect-test.googleusercontent.com/a/my-app",
  "https://www.cursor.com/agents/mcp/oauth/callback",
  "https://vscode.dev/redirect",
  "http://127.0.0.1:33418/",
  "http://localhost:8787/callback",
  "http://[::1]:5000/cb",
];

const REJECTED = [
  // Look-alike hosts.
  "https://perplexity.ai.evil.com/rest/connections/oauth_callback",
  "https://chatgpt.com.attacker.io/connector_platform_oauth_redirect",
  "https://www.perplexity.ai.evil.com/rest/connections/oauth_callback",
  "https://evil-perplexity.ai/rest/connections/oauth_callback",
  "https://oauth-redirect.googleusercontent.com.evil.com/r/x",
  "https://evil.googleusercontent.com/r/x",
  "https://cursor.com.evil.io/agents/mcp/oauth/callback",
  "https://vscode.dev.evil.io/redirect",
  // Unknown custom schemes, also on a pinned host or loopback.
  "evil://callback",
  "cursor://anysphere.cursor-mcp/oauth/callback",
  "grokbot://mcp/oauth/callback",
  "javascript:alert(1)",
  "custom://localhost/callback",
  "ftp://claude.ai/api/mcp/auth_callback",
  // Near-miss paths on pinned hosts.
  "https://www.perplexity.ai/rest/connections/oauth_callback2",
  "https://www.perplexity.ai/rest/connections/",
  "https://www.perplexity.ai/",
  "https://perplexity.ai/rest/connections/oauth_callback",
  "https://oauth-redirect.googleusercontent.com/x/my-project",
  "https://oauth-redirect.googleusercontent.com/r/",
  "https://www.cursor.com/agents/mcp/oauth/callback/extra",
  "https://cursor.com/agents/mcp/oauth/callback",
  "https://vscode.dev/redirect/evil",
  "https://vscode.dev/",
  // Wrong scheme or port on a pinned host.
  "http://www.perplexity.ai/rest/connections/oauth_callback",
  "http://chatgpt.com/connector_platform_oauth_redirect",
  "https://vscode.dev:8443/redirect",
  // Shape rules.
  "https://claude.ai/api/mcp/auth_callback#frag",
  "https://user:pw@claude.ai/api/mcp/auth_callback",
  "not a url",
  `https://claude.ai/${"a".repeat(600)}`,
];

describe("validateRedirectUri", () => {
  for (const uri of ACCEPTED) {
    it(`accepts ${uri}`, () => {
      assert.equal(validateRedirectUri(uri), null);
    });
  }
  for (const uri of REJECTED) {
    it(`rejects ${uri.slice(0, 80)}`, () => {
      assert.notEqual(validateRedirectUri(uri), null);
    });
  }
});
