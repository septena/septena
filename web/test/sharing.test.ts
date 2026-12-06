import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApiError, SeptenaApiClient } from "../src/lib/api/client.ts";
import {
  findProjectByShareId,
  formatShareInviteExpiry,
  orderedShareMembers,
  parseShareError,
  parseShareInviteToken,
} from "../src/lib/sharing.ts";
import type { ProjectRow, ProjectShare } from "../src/lib/types.ts";

const VALID_SHARE_ID = `sp_${"A".repeat(32)}`;
const VALID_TOKEN = `${VALID_SHARE_ID}.${"b".repeat(32)}`;

describe("parseShareInviteToken", () => {
  it("parses bare tokens, https URLs, custom schemes, and relative /join paths", () => {
    assert.equal(parseShareInviteToken(VALID_TOKEN), VALID_TOKEN);
    assert.equal(parseShareInviteToken(`  ${VALID_TOKEN}  `), VALID_TOKEN);
    assert.equal(parseShareInviteToken(`https://api.septena.app/join/${VALID_TOKEN}`), VALID_TOKEN);
    assert.equal(parseShareInviteToken(`https://web.septena.app/join/${VALID_TOKEN}/?ref=mail#top`), VALID_TOKEN);
    assert.equal(parseShareInviteToken(`septask://join/${VALID_TOKEN}`), VALID_TOKEN);
    assert.equal(parseShareInviteToken(`septena://join/${VALID_TOKEN}`), VALID_TOKEN);
    assert.equal(parseShareInviteToken(`/join/${VALID_TOKEN}`), VALID_TOKEN);
  });

  it("rejects empty strings, wrong paths, unsupported schemes, and malformed tokens", () => {
    assert.equal(parseShareInviteToken(""), null);
    assert.equal(parseShareInviteToken("   "), null);
    assert.equal(parseShareInviteToken(`https://api.septena.app/share/${VALID_TOKEN}`), null);
    assert.equal(parseShareInviteToken(`ftp://join/${VALID_TOKEN}`), null);
    assert.equal(parseShareInviteToken("https://api.septena.app/join/sp_short.bad"), null);
    assert.equal(parseShareInviteToken("septask://task/abc123"), null);
  });
});

describe("share member and project helpers", () => {
  const share: ProjectShare = {
    id: VALID_SHARE_ID,
    role: "editor",
    me: "m_bbbbbbbbbbbbbbbb",
    members: [
      { id: "m_aaaaaaaaaaaaaaaa", name: "Alice", role: "owner" },
      { id: "m_bbbbbbbbbbbbbbbb", name: "Bob", role: "editor" },
      { id: "m_cccccccccccccccc", name: "Cara", role: "editor" },
    ],
  };

  it("orders current member first when meFirst is enabled", () => {
    assert.deepEqual(
      orderedShareMembers(share, true).map((m) => m.id),
      ["m_bbbbbbbbbbbbbbbb", "m_aaaaaaaaaaaaaaaa", "m_cccccccccccccccc"],
    );
    assert.deepEqual(
      orderedShareMembers(share, false).map((m) => m.id),
      ["m_aaaaaaaaaaaaaaaa", "m_bbbbbbbbbbbbbbbb", "m_cccccccccccccccc"],
    );
  });

  it("finds active project replica by share id and ignores deleted rows", () => {
    const deleted: ProjectRow = {
      id: "p-deleted",
      title: "Old",
      status: "active",
      deletedAt: "2026-12-01T00:00:00Z",
      share,
    };
    const active: ProjectRow = {
      id: "p-live",
      title: "Trip",
      status: "active",
      share,
    };
    assert.equal(findProjectByShareId([deleted, active], VALID_SHARE_ID)?.id, "p-live");
    assert.equal(findProjectByShareId([deleted], VALID_SHARE_ID), null);
    assert.equal(findProjectByShareId([active], "sp_missing"), null);
  });

  it("formats invite expiry labels", () => {
    const ts = Date.UTC(2026, 11, 13, 12, 0, 0);
    const label = formatShareInviteExpiry(ts, "en");
    assert.ok(label.startsWith("Expires "));
    assert.ok(label.includes("2026"));
  });

  it("maps API errors to localized messages and upsell ids", () => {
    const upsellErr = new ApiError(
      402,
      "shares_not_in_plan",
      "Plus lets you share",
      JSON.stringify({ error: "shares_not_in_plan", upsell: "share_create", message: "Plus lets you share" }),
    );
    assert.deepEqual(parseShareError(upsellErr, "en"), {
      message: "Plus lets you share",
      upsellId: "share_create",
    });

    const proFullErr = new ApiError(
      402,
      "share_people_full",
      "This plan shares your projects with up to 10 people.",
      JSON.stringify({ error: "share_people_full", upsell: null, message: "This plan shares your projects with up to 10 people." }),
    );
    assert.deepEqual(parseShareError(proFullErr, "en"), {
      message: "This plan shares your projects with up to 10 people.",
      upsellId: null,
    });

    assert.equal(parseShareError(new ApiError(401, "unauthorized"), "en").message, "Sign in to Septena first.");
    assert.equal(
      parseShareError(new ApiError(409, "share_full"), "en").message,
      "This project has no room for another member or invite.",
    );
    assert.equal(
      parseShareError(new ApiError(404, "not_found"), "en").message,
      "This invite no longer works. Ask for a new link.",
    );
    assert.equal(parseShareError(new Error("network"), "en").message, "Could not reach Septena.");
  });
});

describe("SeptenaApiClient /v1/shares/* methods", () => {
  it("calls each share endpoint with the expected method, path, body, and parses responses", async () => {
    const calls: Array<{ url: string; method: string; body: string | null }> = [];
    const originalFetch = globalThis.fetch;

    const shareFixture: ProjectShare = {
      id: VALID_SHARE_ID,
      role: "owner",
      me: "m_aaaaaaaaaaaaaaaa",
      members: [{ id: "m_aaaaaaaaaaaaaaaa", name: "Alice", role: "owner", avatar: { kind: "initials", color: "persimmon", updatedAt: 1 } }],
    };

    const responses: Record<string, { status: number; json?: unknown }> = {
      "POST /v1/auth/refresh": {
        status: 200,
        json: { accessToken: "tok-test", expiresIn: 900, userId: "user-1" },
      },
      "POST /v1/shares": { status: 201, json: { share: shareFixture } },
      [`GET /v1/shares/${VALID_SHARE_ID}`]: {
        status: 200,
        json: {
          share: shareFixture,
          invites: [{ id: "inv_1", createdAt: 1000, expiresAt: 2000 }],
        },
      },
      [`POST /v1/shares/${VALID_SHARE_ID}/invites`]: {
        status: 201,
        json: {
          invite: { id: "inv_2", createdAt: 1500, expiresAt: 2500 },
          url: `https://api.septena.app/join/${VALID_TOKEN}`,
        },
      },
      [`DELETE /v1/shares/${VALID_SHARE_ID}/invites/inv_2`]: { status: 204 },
      [`DELETE /v1/shares/${VALID_SHARE_ID}/members/m_bbbbbbbbbbbbbbbb`]: { status: 204 },
      [`DELETE /v1/shares/${VALID_SHARE_ID}`]: { status: 204 },
      "POST /v1/shares/preview": {
        status: 200,
        json: { title: "Home Renovation", from: "Alice", members: 2 },
      },
      "POST /v1/shares/join": {
        status: 200,
        json: { shareId: VALID_SHARE_ID, title: "Home Renovation" },
      },
    };

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? "GET";
      const path = new URL(url).pathname;
      const body = typeof init?.body === "string" ? init.body : null;
      calls.push({ url, method, body });
      const key = `${method} ${path}`;
      const match = responses[key];
      if (!match) return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
      if (match.status === 204) return new Response(null, { status: 204 });
      return new Response(JSON.stringify(match.json), {
        status: match.status,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    try {
      const client = new SeptenaApiClient("https://api.example.test");
      await client.restoreSession();
      calls.length = 0;

      const created = await client.createShare("proj-1", "Alice");
      assert.equal(created.id, VALID_SHARE_ID);
      assert.equal(created.members[0].name, "Alice");

      const details = await client.getShareDetails(VALID_SHARE_ID);
      assert.equal(details.invites.length, 1);
      assert.equal(details.invites[0].id, "inv_1");

      const invite = await client.createShareInvite(VALID_SHARE_ID);
      assert.equal(invite.invite.id, "inv_2");
      assert.equal(invite.url, `https://api.septena.app/join/${VALID_TOKEN}`);

      await client.revokeShareInvite(VALID_SHARE_ID, "inv_2");
      await client.endShareMembership(VALID_SHARE_ID, "m_bbbbbbbbbbbbbbbb");
      await client.stopShare(VALID_SHARE_ID);

      const preview = await client.previewShareInvite(VALID_TOKEN);
      assert.equal(preview.title, "Home Renovation");
      assert.equal(preview.from, "Alice");
      assert.equal(preview.members, 2);

      const joined = await client.joinShareInvite(VALID_TOKEN, "Bob");
      assert.equal(joined.shareId, VALID_SHARE_ID);
      assert.equal(joined.title, "Home Renovation");

      assert.equal(calls.length, 8);
      assert.deepEqual(JSON.parse(calls[0].body!), { projectId: "proj-1", name: "Alice" });
      assert.deepEqual(JSON.parse(calls[6].body!), { token: VALID_TOKEN });
      assert.deepEqual(JSON.parse(calls[7].body!), { token: VALID_TOKEN, name: "Bob" });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("throws ApiError with rawBody on 402 upsell and 409 share_full", async () => {
    const originalFetch = globalThis.fetch;
    let nextStatus = 402;
    let nextPayload: unknown = {
      error: "shares_not_in_plan",
      limit: "sharePeople",
      upsell: "share_create",
      message: "Sharing needs Plus",
    };

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (new URL(url).pathname === "/v1/auth/refresh") {
        return new Response(JSON.stringify({ accessToken: "tok-test", expiresIn: 900, userId: "user-1" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify(nextPayload), {
        status: nextStatus,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    try {
      const client = new SeptenaApiClient("https://api.example.test");
      await client.restoreSession();
      await assert.rejects(
        () => client.createShare("proj-1", "Alice"),
        (err: unknown) =>
          err instanceof ApiError &&
          err.status === 402 &&
          err.code === "shares_not_in_plan" &&
          err.rawBody.includes("share_create"),
      );

      nextStatus = 409;
      nextPayload = { error: "share_full" };
      await assert.rejects(
        () => client.joinShareInvite(VALID_TOKEN, "Bob"),
        (err: unknown) => err instanceof ApiError && err.status === 409 && err.code === "share_full",
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
