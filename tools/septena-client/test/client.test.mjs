import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient, parseRpc, taskUrl, SeptenaError, DEFAULT_BASE_URL } from "../index.mjs";

function mockFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : null;
    calls.push({ url, headers: init?.headers, body });
    return handler(url, init, body);
  };
  fn.calls = calls;
  return fn;
}

function okRpc(payload) {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      result: { content: [{ type: "text", text: JSON.stringify(payload) }] },
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

test("parseRpc reads JSON and SSE replies", () => {
  assert.deepEqual(parseRpc('{"result":{"ok":true}}'), { result: { ok: true } });
  assert.deepEqual(parseRpc('event: message\ndata: {"result":{"ok":2}}\n\n'), { result: { ok: 2 } });
  assert.equal(parseRpc("not json"), null);
});

test("taskUrl validates task ids", () => {
  assert.equal(taskUrl("abc_123-X"), "septena://task/abc_123-X");
  for (const bad of ["", "a b", "a/b", "../x", "x?y=1", null, undefined]) {
    assert.equal(taskUrl(bad), null);
  }
});

test("createClient sends MCP tools/call with bearer key and helpers map arguments", async () => {
  const fetchFn = mockFetch((_url, _init, body) => {
    if (body.params.name === "tasks_list") return okRpc({ tasks: [{ id: "t1", title: "Buy milk" }] });
    if (body.params.name === "tasks_search") return okRpc({ tasks: [] });
    if (body.params.name === "tasks_create") return okRpc({ id: "t2", placement: "committed" });
    if (body.params.name === "tasks_complete") return okRpc({ id: "t1" });
    if (body.params.name === "tasks_update") return okRpc({ id: "t1", starred: true });
    return okRpc({});
  });

  const client = createClient({
    key: "sk1.test-key",
    baseUrl: `${DEFAULT_BASE_URL}/`,
    userAgent: "test-agent/1.0",
    fetch: fetchFn,
  });

  const listed = await client.list("today", { limit: 50 });
  assert.equal(listed.tasks[0].id, "t1");
  assert.equal(fetchFn.calls[0].url, "https://api.septena.app/mcp");
  assert.equal(fetchFn.calls[0].headers.Authorization, "Bearer sk1.test-key");
  assert.equal(fetchFn.calls[0].headers["User-Agent"], "test-agent/1.0");
  assert.deepEqual(fetchFn.calls[0].body.params, {
    name: "tasks_list",
    arguments: { view: "today", limit: 50 },
  });

  await client.search("milk", { status: "open" });
  assert.deepEqual(fetchFn.calls[1].body.params, {
    name: "tasks_search",
    arguments: { query: "milk", status: "open" },
  });

  const created = await client.create({ title: "Ship it", origin: "user_request" });
  assert.equal(created.id, "t2");

  await client.complete("t1");
  assert.deepEqual(fetchFn.calls[3].body.params, {
    name: "tasks_complete",
    arguments: { id: "t1" },
  });

  await client.update("t1", { starred: true });
  assert.deepEqual(fetchFn.calls[4].body.params, {
    name: "tasks_update",
    arguments: { id: "t1", starred: true },
  });
});

test("createClient surfaces structured server refusals (human_accepts, stopped, paused)", async () => {
  const fetchFn = mockFetch(() =>
    new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify({
                error: {
                  code: "human_accepts",
                  message: "Only the user can complete an agent-assigned task.",
                  hint: "Call tasks_set_endstate(needs_verify) instead.",
                  retryable: false,
                },
              }),
            },
          ],
        },
      }),
      { status: 200 },
    ),
  );

  const client = createClient({ key: "sk1.test", fetch: fetchFn });
  await assert.rejects(
    () => client.complete("t1"),
    (err) =>
      err instanceof SeptenaError &&
      err.code === "human_accepts" &&
      err.message === "Only the user can complete an agent-assigned task." &&
      err.hint === "Call tasks_set_endstate(needs_verify) instead." &&
      err.retryable === false,
  );
});

test("createClient handles 401 and missing key clearly", async () => {
  const noKey = createClient({ key: "", fetch: mockFetch(() => okRpc({})) });
  await assert.rejects(() => noKey.list("today"), (err) => err instanceof SeptenaError && err.code === "missing_key");

  const unauth = createClient({
    key: "sk1.bad",
    fetch: mockFetch(() => new Response("Unauthorized", { status: 401 })),
  });
  await assert.rejects(
    () => unauth.list("today"),
    (err) => err instanceof SeptenaError && err.code === "unauthorized" && err.status === 401,
  );
});
