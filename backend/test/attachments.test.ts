import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";
installWorkerTestHooks();

const { Hono } = await import("hono");
const { addAttachment, agentUpload, attachmentsOut, getAttachment, zAttachmentArgs, MAX_AGENT_FILE_BYTES } = await import("../src/shadow/attachments.ts");
const { Refusal } = await import("../src/errors.ts");
const { verifyAccessToken, signAccessToken } = await import("../src/api/session.ts");

const ACTOR = "mcp:Claude Code";
const USER = "u_test";

let store: Awaited<ReturnType<typeof createTestTaskStore>>["store"];
let files: Map<string, Uint8Array>;
let env: never;
let app: InstanceType<typeof Hono>;

const { grantRow } = await import("../src/entitlement/entitlement.ts");

beforeEach(async () => {
  ({ store } = await createTestTaskStore());
  // Files need a plan with file room (ADR 0092): the free account adds none.
  store.putEntitlement(grantRow("grant:test", "plus", null, null), "admin");
  files = new Map();
  env = {
    ENTITLEMENT_ENFORCE: "false",
    SESSION_SIGNING_KEY: Buffer.alloc(32, 7).toString("base64"),
    API_PUBLIC_URL: "https://api.test",
    TASK_STORE: { idFromName: (n: string) => n, get: () => store },
    ATTACHMENTS: {
      put: async (k: string, v: Uint8Array) => { files.set(k, v); },
      get: async (k: string) => {
        const v = files.get(k);
        return v ? { arrayBuffer: async () => v.slice().buffer } : null;
      },
      delete: async (k: string) => { files.delete(k); },
    },
  } as never;
  app = new Hono();
  app.put("/v1/agent/upload", agentUpload as never);
  store.push([{ clientOpId: "op_create_task", op: "upsert", entity: "task", id: "t1", fields: { title: "T", status: "open" } }] as never, "app:test");
});

const add = (a: Record<string, unknown>) => {
  const args = zAttachmentArgs.tasks_attachment_add.parse({ task_id: "t1", filename: "a.md", content_type: "text/markdown", ...a });
  return addAttachment(env, store as never, USER, ACTOR, args) as Promise<Record<string, any>>;
};
const put = (token: string, body: string) =>
  app.request("/v1/agent/upload", { method: "PUT", body, headers: { Authorization: `Bearer ${token}`, "Content-Length": String(body.length) } }, env);

describe("tasks_attachment_add", () => {
  it("stores text and base64 from the call", async () => {
    const r = await add({ text: "héllo", content_type: "text/markdown; charset=utf-8" });
    assert.equal(r.attached, true);
    assert.equal(new TextDecoder().decode(files.get(`u/${USER}/att/${r.id}`)), "héllo");
    await add({ filename: "b.png", content_type: "image/png", base64: "AQID" });
    assert.deepEqual(attachmentsOut(store.readAttachments("t1")).map((x) => [x.filename, x.contentType, x.byteCount, x.uploaded]),
      [["a.md", "text/markdown", 6, true], ["b.png", "image/png", 3, true]]);
  });

  it("refuses bad input and unknown tasks", async () => {
    for (const filename of ["../x", "a/b", "a\\b", "..", "a‮gpj.exe"]) await assert.rejects(async () => add({ filename, text: "x" }));
    await assert.rejects(async () => add({ content_type: "nope", text: "x" }));
    await assert.rejects(async () => add({ text: "x", base64: "AQID" }));
    await assert.rejects(add({ base64: "%%%" }), /not valid base64/);
    await assert.rejects(add({ text: "" }), /empty/);
    await assert.rejects(add({ task_id: "nope", text: "x" }), /Task not found/);
    assert.equal(files.size, 0);
  });

  it("keeps nothing on a stopped task", async () => {
    store.push([{ clientOpId: "op_stop_task", op: "upsert", entity: "convo", id: "t1", fields: { stoppedAt: new Date().toISOString() } }] as never, "app:test");
    await assert.rejects(add({ text: "x" }), /stopped/);
    assert.equal(files.size, 0);
    assert.equal(store.readAttachments("t1").length, 0);
  });

  it("drops the row when the bytes cannot be stored", async () => {
    (env as any).ATTACHMENTS.put = async () => { throw new Error("r2 down"); };
    await assert.rejects(add({ text: "x" }), /r2 down/);
    assert.equal(store.readAttachments("t1").length, 0);
  });

  it("refuses a free account, also before limits are enforced (ADR 0092)", async () => {
    store.putEntitlement({ ...grantRow("grant:test", "plus", Date.now() - 1, null) }, "admin");
    await assert.rejects(add({ text: "x" }), /Attachments need Plus/);
    await assert.rejects(add({}), /Attachments need Plus/);
    assert.equal(files.size, 0);
    assert.equal(store.readAttachments("t1").length, 0);
  });

  it("takes one upload per token", async () => {
    const r = await add({});
    assert.equal(r.attached, false);
    assert.equal(store.readAttachments("t1").length, 0);
    const { token } = r.upload;
    assert.ok(!r.upload.url.includes(token));
    const ok = await put(token, "bytes");
    assert.equal(ok.status, 200);
    assert.equal(store.readAttachments("t1").length, 1);
    assert.equal((await put(token, "again")).status, 409);
    const { id } = (await ok.json()) as { id: string };
    store.push([{ clientOpId: "op_delete_att", op: "delete", entity: "attachment", id }] as never, "app:test");
    assert.equal((await put(token, "again")).status, 409);
  });

  it("accepts no other token kind, and its token opens nothing else", async () => {
    const { upload } = await add({});
    assert.equal(await verifyAccessToken(env, upload.token), null);
    assert.equal((await put(await signAccessToken(env, USER, "sid"), "x")).status, 401);
    assert.equal((await put(`${upload.token}x`, "x")).status, 401);
  });

  it("refuses a file over 10 MB", async () => {
    const { upload } = await add({});
    const res = await app.request("/v1/agent/upload", {
      method: "PUT", body: "x", headers: { Authorization: `Bearer ${upload.token}`, "Content-Length": String(MAX_AGENT_FILE_BYTES + 1) },
    }, env);
    assert.equal(res.status, 413);
  });
});

describe("tasks_attachment_get (#1662)", () => {
  const get = (a: Record<string, unknown>, user = USER) => {
    const args = zAttachmentArgs.tasks_attachment_get.parse({ task_id: "t1", ...a });
    return getAttachment(env, store as never, user, args);
  };

  it("returns image, text, JSON, and binary resource content for own task", async () => {
    const img = await add({ filename: "shot.png", content_type: "image/png", base64: "AQID" });
    const imgOut = await get({ attachment_id: img.id });
    assert.equal(imgOut.content.length, 2);
    assert.deepEqual(imgOut.content[0], { type: "image", data: "AQID", mimeType: "image/png" });
    assert.equal(imgOut.content[1].type, "text");
    assert.match((imgOut.content[1] as { text: string }).text, /shot\.png.*3 bytes/);

    const txt = await add({ filename: "notes.md", content_type: "text/markdown", text: "héllo" });
    const txtOut = await get({ attachment_id: txt.id });
    assert.deepEqual(txtOut.content, [{ type: "text", text: "héllo" }]);

    const json = await add({ filename: "data.json", content_type: "application/json", text: '{"ok":true}' });
    const jsonOut = await get({ attachment_id: json.id });
    assert.deepEqual(jsonOut.content, [{ type: "text", text: '{"ok":true}' }]);

    const pdf = await add({ filename: "doc.pdf", content_type: "application/pdf", base64: "JVBERi0=" });
    const pdfOut = await get({ attachment_id: pdf.id });
    assert.deepEqual(pdfOut.content, [{
      type: "resource",
      resource: {
        uri: `septena://tasks/t1/attachments/${pdf.id}`,
        mimeType: "application/pdf",
        blob: "JVBERi0=",
      },
    }]);
  });

  it("refuses another account's attachment id or unknown task with 404", async () => {
    const img = await add({ filename: "shot.png", content_type: "image/png", base64: "AQID" });
    await assert.rejects(get({ attachment_id: img.id }, "u_other"), (err: unknown) => err instanceof Refusal && err.code === "not_found");
    await assert.rejects(get({ attachment_id: "att_missing" }), (err: unknown) => err instanceof Refusal && err.code === "not_found");
    await assert.rejects(get({ task_id: "t_missing", attachment_id: img.id }), (err: unknown) => err instanceof Refusal && err.code === "not_found");
  });

  it("refuses an attachment with uploaded: false using not_uploaded", async () => {
    store.push([{
      clientOpId: "op_local_att",
      op: "upsert",
      entity: "attachment",
      id: "att_local",
      fields: { taskId: "t1", filename: "local.png", contentType: "image/png", byteCount: 12, position: 0, createdAt: new Date().toISOString() },
    }] as never, "app:test");
    await assert.rejects(
      get({ attachment_id: "att_local" }),
      (err: unknown) => err instanceof Refusal && err.code === "not_uploaded" && /only on the device/i.test(err.message),
    );
  });

  it("refuses when agentsPaused is true", async () => {
    const txt = await add({ filename: "notes.md", content_type: "text/markdown", text: "hi" });
    store.push([{
      clientOpId: "op_pause_agents",
      op: "upsert",
      entity: "setting",
      id: "agentsPaused",
      fields: { value: true },
    }] as never, "app:test");
    await assert.rejects(
      get({ attachment_id: txt.id }),
      (err: unknown) => err instanceof Refusal && err.code === "paused",
    );
  });

  it("refuses a file over 10 MB with 413", async () => {
    store.push([{
      clientOpId: "op_big_att",
      op: "upsert",
      entity: "attachment",
      id: "att_big",
      fields: { taskId: "t1", filename: "big.bin", contentType: "application/octet-stream", byteCount: MAX_AGENT_FILE_BYTES + 1, position: 0, createdAt: new Date().toISOString() },
    }] as never, "app:test");
    store.finishUpload("att_big", "app:test");
    await assert.rejects(
      get({ attachment_id: "att_big" }),
      (err: unknown) => (err as { status?: number }).status === 413,
    );
  });
});
