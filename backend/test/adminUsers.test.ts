// The operator read of who uses the app: GET /v1/admin/users.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import {
  createTestAccountStore,
  createTestPairingStore,
  createTestTaskStore,
  installWorkerTestHooks,
} from "./taskStoreHarness.ts";

installWorkerTestHooks();
const { api } = await import("../src/api/routes.ts");

const TOKEN = "test-admin-token-0123456789abcdef";

function memoryKv() {
  const map = new Map<string, string>();
  return {
    get: async (k: string) => map.get(k) ?? null,
    put: async (k: string, v: string) => void map.set(k, v),
    delete: async (k: string) => void map.delete(k),
  };
}

function proxy(target: () => Promise<any>) {
  return new Proxy({}, {
    get: (_t, prop) =>
      prop === "then"
        ? undefined
        : async (...args: unknown[]) => {
            const t = await target();
            return t[prop as string](...args);
          },
  });
}

async function setup() {
  const { store: accountStore } = await createTestAccountStore();
  const { store: pairing } = await createTestPairingStore();
  const stores = new Map<string, any>();
  const env: any = {
    API_PUBLIC_URL: "https://api.septena.app",
    STATE: memoryKv(),
    TOKENS: memoryKv(),
    CLIENTS: memoryKv(),
    ADMIN_TOKEN: TOKEN,
    TASK_STORE: {
      idFromName: (n: string) => n,
      get: (id: string) =>
        proxy(async () => {
          if (!stores.has(id)) stores.set(id, (await createTestTaskStore()).store);
          return stores.get(id);
        }),
    },
    ACCOUNT_STORE: { idFromName: (n: string) => n, get: () => proxy(async () => accountStore) },
    PAIRING: { idFromName: (n: string) => n, get: () => proxy(async () => pairing) },
  };
  const app = new Hono();
  app.route("/v1", api);
  const get = (path: string, token?: string) =>
    app.fetch(
      new Request(`https://api.septena.app/v1${path}`, {
        headers: token ? { "X-Admin-Token": token } : {},
      }),
      env,
      { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
    );
  return { env, accountStore, get };
}

describe("GET /v1/admin/users", () => {
  it("is closed without the operator token", async () => {
    const { env, get } = await setup();
    assert.equal((await get("/admin/users")).status, 403);
    assert.equal((await get("/admin/users", "wrong")).status, 403);
    delete env.ADMIN_TOKEN;
    assert.equal((await get("/admin/users", TOKEN)).status, 404);
  });

  it("lists accounts and leaves excluded ones out unless asked", async () => {
    const { env, accountStore, get } = await setup();
    const a = await accountStore.resolveOrCreateIdentity("email", "first@example.com", undefined, Date.now());
    const b = await accountStore.resolveOrCreateIdentity("email", "second@example.com", undefined, Date.now());
    env.ADMIN_EXCLUDED_ACCOUNTS = b.userId;

    const report: any = await (await get("/admin/users", TOKEN)).json();
    assert.equal(report.total, 1);
    assert.equal(report.newToday, 1);
    assert.deepEqual(report.users.map((u: any) => u.userId), [a.userId]);

    const all: any = await (await get("/admin/users?all=1", TOKEN)).json();
    assert.equal(all.total, 2);
  });
});
