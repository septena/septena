import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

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

// /oauth/register keeps the URIs that pass the policy and refuses only when
// none pass (RFC 7591 lets the server change the metadata it returns).
describe("registerClient redirect filtering", async () => {
  const { Hono } = await import("hono");
  const { registerClient } = await import("../src/oauth/register.ts");
  const saved: { redirectUris: string[] }[] = [];
  const app = new Hono();
  app.post("/oauth/register", (c) =>
    registerClient(c as never, async (_env, rec) => { saved.push(rec); }, "test_oauth_register"));
  const register = (redirect_uris: string[]) =>
    app.request("/oauth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris, client_name: "probe" }),
    });

  it("registers only the allowed URIs of a mixed list", async () => {
    const res = await register([
      "cursor://anysphere.cursor-mcp/oauth/callback",
      "https://www.cursor.com/agents/mcp/oauth/callback",
      "http://localhost:8787/callback",
    ]);
    assert.equal(res.status, 200);
    const body = await res.json() as { client_id: string; redirect_uris: string[] };
    const kept = ["https://www.cursor.com/agents/mcp/oauth/callback", "http://localhost:8787/callback"];
    assert.ok(body.client_id);
    assert.deepEqual(body.redirect_uris, kept);
    assert.deepEqual(saved.at(-1)?.redirectUris, kept);
  });

  it("refuses a list with no allowed URI", async () => {
    const before = saved.length;
    const res = await register([
      "cursor://anysphere.cursor-mcp/oauth/callback",
      "https://chatgpt.com.attacker.io/connector_platform_oauth_redirect",
    ]);
    assert.equal(res.status, 400);
    const body = await res.json() as { error: string };
    assert.equal(body.error, "invalid_redirect_uri");
    assert.equal(saved.length, before);
  });
});
