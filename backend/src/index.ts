import { Hono } from "hono";
import type { Env } from "./env.js";
import { BUILD_COMMIT } from "./buildInfo.js";
import { MARK_SVG } from "./generated/brand.js";
import { api } from "./api/routes.js";
import { plusContinue, plusLanding, plusStart } from "./api/plusLinks.js";
import { joinLanding } from "./api/shares.js";
import { appleAppSiteAssociationRoute, assetLinksRoute } from "./api/appLinks.js";
import { admin } from "./admin/routes.js";
import { runScheduled } from "./scheduled.js";
import { betaAnswerPage, betaAnswerSave, betaStoryPage, betaStorySave, betaUnsubscribePage, betaUnsubscribeSave } from "./api/beta.js";
import { unsubscribePage, unsubscribeSave } from "./api/lifecycleMails.js";
import * as oauth from "./shadow/oauth.js";
import * as agentSignup from "./shadow/agentSignup.js";
import { previewMcpHandler } from "./shadow/mcp.js";
import { configureLogSampling, logEvent, newRequestId, REQUEST_ID_HEADER } from "./util.js";
import { ONBOARD_MARKDOWN } from "./shadow/prompts.js";
import SKILL_MARKDOWN from "../skill.md";
import OPENAPI from "./generated/openapi.json";
import coreWasm from "./core/wasm/septena_core_wasm_bg.wasm";
import { initCore } from "./core/index.js";

// The shared core (ADR 0025), compiled at bundle time, instantiated once per
// isolate. The Durable Objects exported below share this isolate.
initCore(coreWasm);

export { TaskStore } from "./store/TaskStore.js";
export { ProjectStore } from "./store/ProjectStore.js";
export { AccountStore } from "./store/AccountStore.js";
export { IdentityStore } from "./store/IdentityStore.js";
export { RateLimitStore } from "./store/RateLimitStore.js";
export { PairingStore } from "./shadow/PairingStore.js";
export { SupportStore } from "./support/store.js";

const app = new Hono<{ Bindings: Env }>();

// The old CloudKit connector on mcp.septena.app was decommissioned on
// 2026-11-20. Its custom domain is gone from wrangler.toml; this answers any
// request that still reaches the Worker under that host, so a stale Claude
// connector gets a clear reason instead of the task connector's handlers.
const RETIRED_HOST = "mcp.septena.app";
app.use("*", async (c, next) => {
  if (new URL(c.req.url).host !== RETIRED_HOST) return next();
  return c.text(
    "mcp.septena.app was retired on 2026-11-20. Septena tasks are at https://api.septena.app/mcp (pair it from Septena).",
    410,
  );
});

// Copy window of the account move: nothing may write to the old stores while
// they are copied. Admin routes stay open for the copy itself.
app.use("*", async (c, next) => {
  if (c.env.MAINTENANCE !== "true") return next();
  const path = new URL(c.req.url).pathname;
  if (path === "/health" || path.startsWith("/v1/admin/")) return next();
  return c.json({ error: "maintenance" }, 503, { "Retry-After": "300" });
});

// One request id on every answer (docs/SUPPORT_SPEC.md §12). A client keeps
// the id of its last failed request and sends it with a support message, so
// the message joins the error log. The id is random and holds no user data.
app.use("*", async (c, next) => {
  const id = newRequestId();
  await next();
  if (c.res.status === 101) return;
  try {
    c.res.headers.set(REQUEST_ID_HEADER, id);
  } catch {
    const headers = new Headers(c.res.headers);
    headers.set(REQUEST_ID_HEADER, id);
    c.res = new Response(c.res.body, { status: c.res.status, statusText: c.res.statusText, headers });
  }
  if (c.res.status >= 500) logEvent("request_failed", { requestId: id, status: c.res.status, method: c.req.method });
});

app.get("/health", (c) => c.json({ ok: true, commit: BUILD_COMMIT }, 200, { "Cache-Control": "no-store" }));

// The api.septena.app mark (Septena Compass in Haskap, src/generated/brand.ts).
// Browsers ask for /favicon.ico on their own; both paths serve the SVG.
const favicon = () =>
  new Response(MARK_SVG, {
    headers: { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" },
  });
app.get("/favicon.svg", favicon);
app.get("/favicon.ico", favicon);

// The agent brief for the task tools, as markdown.
app.get("/skill.md", (c) =>
  c.text(SKILL_MARKDOWN, 200, {
    "Content-Type": "text/markdown; charset=utf-8",
    "Cache-Control": "public, max-age=300",
  }),
);

// The OpenAPI 3.1 document for /v1 (ADR 0050 §5). Generated from the route
// validators by scripts/gen-contract.ts; CI fails when it is stale.
app.get("/openapi.json", (c) =>
  c.json(OPENAPI, 200, {
    "Cache-Control": "public, max-age=300",
    "Access-Control-Allow-Origin": "*",
  }),
);

// The onboarding script for bootstrapping areas, projects, notes and tasks (#124).
app.get("/onboard.md", (c) =>
  c.text(ONBOARD_MARKDOWN, 200, {
    "Content-Type": "text/markdown; charset=utf-8",
    "Cache-Control": "public, max-age=300",
  }),
);

// OAuth for the task connector: discovery (RFC 8414, RFC 9728), dynamic
// client registration, and the app-pairing authorize flow (src/shadow/oauth.ts).
app.get("/.well-known/oauth-authorization-server", oauth.authServerMetadata);
app.get("/.well-known/oauth-protected-resource", oauth.protectedResourceMetadata);
// App links: an invite link (/join/<token>) opens the installed app (#560).
app.get("/.well-known/apple-app-site-association", appleAppSiteAssociationRoute);
app.get("/.well-known/assetlinks.json", assetLinksRoute);
// OpenAI apps directory domain verification (docs/CONNECTOR_DIRECTORY_SUBMISSION.md).
app.get("/.well-known/openai-apps-challenge", (c) =>
  c.env.OPENAI_APPS_CHALLENGE
    ? c.text(c.env.OPENAI_APPS_CHALLENGE.trim(), 200, { "Cache-Control": "no-store" })
    : c.text("Not found", 404),
);
// Glama connector ownership claim (docs/CONNECTOR_DIRECTORY_SUBMISSION.md).
app.get("/.well-known/glama.json", (c) =>
  c.env.GLAMA_CLAIM
    ? c.json(
        { $schema: "https://glama.ai/mcp/schemas/connector.json", claim: c.env.GLAMA_CLAIM.trim() },
        200,
        { "Cache-Control": "no-store" },
      )
    : c.text("Not found", 404),
);
app.post("/oauth/register", oauth.register);
app.get("/oauth/authorize", oauth.authorize);
app.get("/oauth/pair/status", oauth.pairStatus);
app.get("/oauth/pair/continue", oauth.pairContinue);
app.post("/oauth/pair/allow", oauth.pairAllow);
app.post("/oauth/pair/email", oauth.pairEmail);
app.get("/oauth/pair/oidc/:provider", oauth.pairOidc);
app.post("/oauth/pair/reviewer", oauth.pairReviewer);
// Where a sign-in QR lands when a system camera opens it (src/shadow/pairQr.ts).
app.get("/pair/:code", oauth.pairLanding);
// Where a human confirms a headless agent account creation/connection (ADR 0056).
app.get("/agent/confirm/:token", agentSignup.confirmPage);
app.post("/agent/confirm/:token", agentSignup.confirmSubmit);
// Where an invite to a shared project opens (src/api/shares.ts).
app.get("/join/:token", joinLanding);
// Where a Plus link opens (src/api/plusLinks.ts).
app.get("/plus/:token", plusLanding);
app.post("/plus/:token/start", plusStart);
app.get("/plus/:token/continue", plusContinue);
// The day-7 beta question (src/api/beta.ts): GET shows, POST answers.
app.get("/beta/answer/:token", betaAnswerPage);
app.post("/beta/answer/:token", betaAnswerSave);
// The day-14 beta questions (src/api/beta.ts): GET shows the form, POST saves.
app.get("/beta/story/:token", betaStoryPage);
app.post("/beta/story/:token", betaStorySave);
// The one-line unsubscribe of the lifecycle mails (ADR 0076 decision 6).
app.get("/mail/unsubscribe/:token", unsubscribePage);
app.post("/mail/unsubscribe/:token", unsubscribeSave);
// The one-line unsubscribe of the beta check-in, question and story mails (#1569).
app.get("/mail/beta-unsubscribe/:token", betaUnsubscribePage);
app.post("/mail/beta-unsubscribe/:token", betaUnsubscribeSave);
app.post("/oauth/token", oauth.token);
app.post("/oauth/revoke", oauth.revoke);

// The task connector (MCP over JSON-RPC, src/shadow/mcp.ts).
app.post("/mcp", previewMcpHandler);

// Revision 2026-07-28 removed the GET stream endpoint and protocol-level
// sessions (which were torn down with DELETE). A server on this revision
// answers both with 405, so an older client fails fast and falls back instead
// of reading a 404 as "there is no MCP endpoint here at all".
app.on(["GET", "DELETE"], "/mcp", (c) =>
  c.text("Method Not Allowed", 405, { Allow: "POST" }),
);

// Task backend API (docs/SEPTENA_BACKEND.md in the app repo).
app.route("/v1", api);

// The admin page (src/admin/), behind Cloudflare Access.
app.route("/admin", admin);

export default {
  fetch(req, env, ctx) {
    configureLogSampling(env);
    return app.fetch(req, env, ctx);
  },
  async scheduled(event, env) {
    configureLogSampling(env);
    await runScheduled(event.cron, env);
  },
} satisfies ExportedHandler<Env>;
