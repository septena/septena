import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

const { clearApnsJwtCache, setApnsFetchForTests, widgetTopicForPlatform } = await import("../src/api/apns.ts");
const { clearFcmTokenCache, sendFcmWidgetPushes } = await import("../src/api/fcm.ts");
const { zPushTokenRegisterBody, zPushTokenDeleteBody } = await import("../src/api/routes.ts");
const { fromBase64Url } = await import("../src/util.ts");

const HEX_A = "a".repeat(64);
const HEX_B = "b".repeat(64);
const HEX_C = "c".repeat(64);
const FCM_A = "fcmTokenAAAAAAAAAAAAAAAAAAAAAA:APA91bExampleCaseSensitive_x";
const HUMAN = "app:ios";

let opCounter = 0;
const opId = () => `wp_${++opCounter}`;

function pemOf(label: string, der: Uint8Array): string {
  const b64 = btoa(String.fromCharCode(...der));
  return `-----BEGIN ${label}-----\n${b64.match(/.{1,64}/g)!.join("\n")}\n-----END ${label}-----`;
}

async function apnsEnv() {
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", kp.privateKey));
  return { APNS_KEY: pemOf("PRIVATE KEY", der), APNS_KEY_ID: "KEY1234567", APNS_TEAM_ID: "TEAM123456", APNS_BUNDLE_ID: "com.septena.tasks" };
}

async function fcmEnv() {
  const kp = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", kp.privateKey));
  const FCM_SERVICE_ACCOUNT = JSON.stringify({
    project_id: "septena-test",
    client_email: "push@septena-test.iam.gserviceaccount.com",
    private_key: pemOf("PRIVATE KEY", der),
  });
  return { env: { FCM_SERVICE_ACCOUNT }, publicKey: kp.publicKey };
}

interface Call { url: string; headers: Record<string, string>; body: string }
function recorder(respond: (c: Call) => Response = () => new Response(null, { status: 200 })) {
  const calls: Call[] = [];
  const fn = (async (input: unknown, init?: RequestInit) => {
    const c: Call = { url: String(input), headers: (init?.headers ?? {}) as Record<string, string>, body: String(init?.body ?? "") };
    calls.push(c);
    return respond(c);
  }) as typeof fetch;
  return { calls, fn };
}

afterEach(() => {
  setApnsFetchForTests(null);
  clearApnsJwtCache();
  clearFcmTokenCache();
});

describe("push token validation", () => {
  const ok = (b: unknown) => zPushTokenRegisterBody.safeParse(b).success;
  it("accepts each platform with its token format and kind", () => {
    assert.ok(ok({ token: HEX_A }));
    assert.ok(ok({ token: HEX_A, platform: "watchos" }));
    for (const platform of ["ios-widgets", "macos-widgets", "watchos-widgets"]) {
      assert.ok(ok({ token: HEX_A, platform, kind: "widget" }), platform);
    }
    assert.ok(ok({ token: FCM_A, platform: "android", kind: "widget" }));
  });
  it("rejects a wrong format, a wrong kind and the old strictness", () => {
    assert.ok(!ok({ token: FCM_A, platform: "ios" }), "FCM token on an Apple platform");
    assert.ok(!ok({ token: "z".repeat(40), platform: "ios-widgets", kind: "widget" }));
    assert.ok(!ok({ token: HEX_A, platform: "ios-widgets" }), "widget platform needs kind widget");
    assert.ok(!ok({ token: HEX_A, platform: "ios", kind: "widget" }), "alert platform with kind widget");
    assert.ok(!ok({ token: "short", platform: "ios" }));
  });
  it("delete accepts both formats", () => {
    assert.ok(zPushTokenDeleteBody.safeParse({ token: HEX_A }).success);
    assert.ok(zPushTokenDeleteBody.safeParse({ token: FCM_A }).success);
    assert.ok(!zPushTokenDeleteBody.safeParse({ token: "no!" }).success);
  });
});

describe("token storage", () => {
  it("keeps kinds apart, keeps FCM case, and agent pushes ignore widget tokens", async () => {
    const { store } = await createTestTaskStore();
    store.upsertPushToken({ token: HEX_A.toUpperCase(), deviceId: "d1", platform: "ios", sandbox: false });
    store.upsertPushToken({ token: HEX_B, deviceId: "d1", platform: "ios-widgets", kind: "widget", sandbox: false });
    store.upsertPushToken({ token: FCM_A, deviceId: "d2", platform: "android", kind: "widget", sandbox: false });
    assert.deepEqual(store.listPushTokens().map((t) => t.token), [HEX_A]);
    assert.deepEqual(store.listPushTokens("widget").map((t) => t.token).sort(), [HEX_B, FCM_A].sort());
    // A widget token on the same device and a different kind does not rotate the alert token away.
    assert.equal(store.listPushTokens().length, 1);
    assert.equal(store.deletePushToken(FCM_A), true);
    assert.equal(store.listPushTokens("widget").length, 1);
  });
});

describe("APNs widget push", () => {
  it("sends push type widgets with the topic per platform and the content-changed payload", async () => {
    clearApnsJwtCache();
    const env = await apnsEnv();
    const rec = recorder();
    setApnsFetchForTests(rec.fn);
    const { store, flushWaitUntil } = await createTestTaskStore(undefined, env);
    store.upsertPushToken({ token: HEX_A, deviceId: "d1", platform: "ios-widgets", kind: "widget", sandbox: false });
    store.upsertPushToken({ token: HEX_B, deviceId: "d2", platform: "macos-widgets", kind: "widget", sandbox: true });
    store.upsertPushToken({ token: HEX_C, deviceId: "d3", platform: "watchos-widgets", kind: "widget", sandbox: false });
    store.push([{ clientOpId: opId(), op: "upsert", entity: "task", id: "t1", fields: { title: "A", status: "open" } }], HUMAN);
    await flushWaitUntil();
    await store.alarm();
    assert.equal(rec.calls.length, 3);
    const byTok = (t: string) => rec.calls.find((c) => c.url.endsWith(t))!;
    assert.equal(byTok(HEX_A).url, `https://api.push.apple.com/3/device/${HEX_A}`);
    assert.equal(byTok(HEX_B).url, `https://api.sandbox.push.apple.com/3/device/${HEX_B}`);
    assert.equal(byTok(HEX_A).headers["apns-topic"], "com.septena.tasks.push-type.widgets");
    assert.equal(byTok(HEX_B).headers["apns-topic"], "com.septena.tasks.push-type.widgets");
    assert.equal(byTok(HEX_C).headers["apns-topic"], "com.septena.tasks.watchkitapp.push-type.widgets");
    for (const c of rec.calls) {
      assert.equal(c.headers["apns-push-type"], "widgets");
      assert.deepEqual(JSON.parse(c.body), { aps: { "content-changed": true } });
      assert.ok(c.headers.authorization.startsWith("bearer "));
    }
    assert.equal(widgetTopicForPlatform("x.y", "watchos-widgets"), "x.y.watchkitapp.push-type.widgets");
  });

  it("prunes tokens on 410 and BadDeviceToken", async () => {
    clearApnsJwtCache();
    const env = await apnsEnv();
    setApnsFetchForTests(recorder((c) =>
      c.url.endsWith(HEX_A) ? new Response("{}", { status: 410 })
        : c.url.endsWith(HEX_B) ? new Response(JSON.stringify({ reason: "BadDeviceToken" }), { status: 400 })
          : new Response(null, { status: 200 })).fn);
    const { store, flushWaitUntil } = await createTestTaskStore(undefined, env);
    for (const [t, d] of [[HEX_A, "d1"], [HEX_B, "d2"], [HEX_C, "d3"]]) {
      store.upsertPushToken({ token: t, deviceId: d, platform: "ios-widgets", kind: "widget", sandbox: false });
    }
    store.push([{ clientOpId: opId(), op: "upsert", entity: "task", id: "t1", fields: { title: "A", status: "open" } }], HUMAN);
    await flushWaitUntil();
    await store.alarm();
    assert.deepEqual(store.listPushTokens("widget").map((t) => t.token), [HEX_C]);
  });
});

describe("coalescing", () => {
  it("many changes arm one alarm and send one push per token", async () => {
    clearApnsJwtCache();
    const env = await apnsEnv();
    const rec = recorder();
    setApnsFetchForTests(rec.fn);
    const { store, flushWaitUntil, alarmAt } = await createTestTaskStore(undefined, env);
    store.upsertPushToken({ token: HEX_A, deviceId: "d1", platform: "ios-widgets", kind: "widget", sandbox: false });
    const before = Date.now();
    for (let i = 0; i < 5; i++) {
      store.push([{ clientOpId: opId(), op: "upsert", entity: "task", id: `t${i}`, fields: { title: `T${i}`, status: "open" } }], HUMAN);
    }
    await flushWaitUntil();
    assert.equal(rec.calls.length, 0, "nothing is sent before the alarm");
    const at = alarmAt()!;
    assert.ok(at >= before + 29_000 && at <= Date.now() + 31_000, "alarm is about 30 s out");
    await store.alarm();
    assert.equal(rec.calls.length, 1);
    await store.alarm();
    assert.equal(rec.calls.length, 1, "the flag is cleared: a second alarm sends nothing");
  });

  it("an account with no widget token sets no widget alarm and sends nothing", async () => {
    const rec = recorder();
    setApnsFetchForTests(rec.fn);
    const { store, flushWaitUntil, alarmAt } = await createTestTaskStore(undefined, await apnsEnv());
    store.push([{ clientOpId: opId(), op: "upsert", entity: "task", id: "t1", fields: { title: "A", status: "open" } }], HUMAN);
    await flushWaitUntil();
    assert.equal(alarmAt() === null || alarmAt()! > Date.now() + 60_000, true);
    assert.equal(rec.calls.length, 0);
  });
});

describe("iPhone silent sync push (M1.6)", () => {
  it("a change sends one background push to each iPhone app token, none to the watch", async () => {
    clearApnsJwtCache();
    const env = await apnsEnv();
    const rec = recorder();
    setApnsFetchForTests(rec.fn);
    const { store, flushWaitUntil, alarmAt } = await createTestTaskStore(undefined, env);
    store.upsertPushToken({ token: HEX_A, deviceId: "d1", platform: "ios", sandbox: false });
    store.upsertPushToken({ token: HEX_B, deviceId: "d2", platform: "watchos", sandbox: false });
    for (let i = 0; i < 3; i++) {
      store.push([{ clientOpId: opId(), op: "upsert", entity: "task", id: `s${i}`, fields: { title: `S${i}`, status: "open" } }], HUMAN);
    }
    await flushWaitUntil();
    assert.ok(alarmAt() !== null, "an iPhone token alone arms the coalesced alarm");
    await store.alarm();
    assert.equal(rec.calls.length, 1);
    const c = rec.calls[0];
    assert.equal(c.url, `https://api.push.apple.com/3/device/${HEX_A}`);
    assert.equal(c.headers["apns-topic"], "com.septena.tasks");
    assert.equal(c.headers["apns-push-type"], "background");
    assert.equal(c.headers["apns-priority"], "5");
    assert.deepEqual(JSON.parse(c.body), { aps: { "content-available": 1 }, septena: "sync" });
  });

  it("prunes a dead iPhone token", async () => {
    clearApnsJwtCache();
    const env = await apnsEnv();
    setApnsFetchForTests(recorder(() => new Response("{}", { status: 410 })).fn);
    const { store, flushWaitUntil } = await createTestTaskStore(undefined, env);
    store.upsertPushToken({ token: HEX_A, deviceId: "d1", platform: "ios", sandbox: false });
    store.push([{ clientOpId: opId(), op: "upsert", entity: "task", id: "s1", fields: { title: "S", status: "open" } }], HUMAN);
    await flushWaitUntil();
    await store.alarm();
    assert.equal(store.listPushTokens().length, 0);
  });
});

describe("FCM widget push", () => {
  it("signs an RS256 JWT, trades it, and sends a data message with a collapse key", async () => {
    const { env, publicKey } = await fcmEnv();
    const rec = recorder((c) =>
      c.url === "https://oauth2.googleapis.com/token"
        ? new Response(JSON.stringify({ access_token: "ya29.test", expires_in: 3600 }), { status: 200 })
        : new Response("{}", { status: 200 }));
    const t0 = 1_800_000_000_000;
    const res = await sendFcmWidgetPushes(env, [FCM_A], 42, { fetchFn: rec.fn, nowMs: t0 });
    assert.deepEqual({ a: res.attempted, d: res.delivered, p: res.pruned }, { a: 1, d: 1, p: [] });

    const oauth = rec.calls[0];
    const form = new URLSearchParams(oauth.body);
    assert.equal(form.get("grant_type"), "urn:ietf:params:oauth:grant-type:jwt-bearer");
    const [h, p, s] = form.get("assertion")!.split(".");
    assert.deepEqual(JSON.parse(new TextDecoder().decode(fromBase64Url(h))), { alg: "RS256", typ: "JWT" });
    const claims = JSON.parse(new TextDecoder().decode(fromBase64Url(p)));
    assert.equal(claims.iss, "push@septena-test.iam.gserviceaccount.com");
    assert.equal(claims.scope, "https://www.googleapis.com/auth/firebase.messaging");
    assert.equal(claims.aud, "https://oauth2.googleapis.com/token");
    assert.equal(claims.exp - claims.iat, 3600);
    assert.equal(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", publicKey, fromBase64Url(s), new TextEncoder().encode(`${h}.${p}`)), true);

    const send = rec.calls[1];
    assert.equal(send.url, "https://fcm.googleapis.com/v1/projects/septena-test/messages:send");
    assert.equal(send.headers.authorization, "Bearer ya29.test");
    assert.deepEqual(JSON.parse(send.body), {
      message: { token: FCM_A, data: { type: "changed", rev: "42" }, android: { priority: "normal", collapse_key: "widgets" } },
    });

    // The access token is cached under its expiry: no second trade.
    await sendFcmWidgetPushes(env, [FCM_A], 43, { fetchFn: rec.fn, nowMs: t0 + 60_000 });
    assert.equal(rec.calls.filter((c) => c.url.includes("oauth2")).length, 1);
  });

  it("prunes on UNREGISTERED and on 404", async () => {
    const { env } = await fcmEnv();
    const T2 = `${FCM_A}_second`;
    const rec = recorder((c) => {
      if (c.url.includes("oauth2")) return new Response(JSON.stringify({ access_token: "t", expires_in: 3600 }), { status: 200 });
      return c.body.includes(T2)
        ? new Response("{}", { status: 404 })
        : new Response(JSON.stringify({ error: { status: "NOT_FOUND", details: [{ errorCode: "UNREGISTERED" }] } }), { status: 400 });
    });
    const res = await sendFcmWidgetPushes(env, [FCM_A, T2], 1, { fetchFn: rec.fn });
    assert.deepEqual(res.pruned.sort(), [FCM_A, T2].sort());
  });

  it("without the secret it sends nothing and logs one fcm_skipped event", async () => {
    const logs: string[] = [];
    const orig = console.log;
    console.log = (...a: unknown[]) => { logs.push(a.join(" ")); };
    try {
      const rec = recorder();
      const res = await sendFcmWidgetPushes({}, [FCM_A], 1, { fetchFn: rec.fn });
      assert.equal(res.skipped, "missing_secret");
      assert.equal(rec.calls.length, 0);
    } finally {
      console.log = orig;
    }
    assert.equal(logs.filter((l) => l.includes("fcm_skipped")).length, 1);
  });

  it("an alarm with only an android token and no secret does not fail", async () => {
    const { store, flushWaitUntil } = await createTestTaskStore();
    store.upsertPushToken({ token: FCM_A, deviceId: "d1", platform: "android", kind: "widget", sandbox: false });
    store.push([{ clientOpId: opId(), op: "upsert", entity: "task", id: "t1", fields: { title: "A", status: "open" } }], HUMAN);
    await flushWaitUntil();
    await store.alarm();
    assert.equal(store.listPushTokens("widget").length, 1, "skipped sends do not prune");
  });
});
