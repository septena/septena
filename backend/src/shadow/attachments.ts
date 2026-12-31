import type { Context } from "hono";
import { z } from "zod";
import type { Env } from "../env.js";
import { attachmentKey, attachmentRefusal } from "../api/attachments.js";
import { signClaims, verifyClaims } from "../api/session.js";
import { planCheckFailed, planFor, upsellLine, type PlanState } from "../entitlement/entitlement.js";
import type { Tool } from "../rpc.js";
import { zId } from "../store/columns.js";
import type { Row } from "../store/TaskStore.js";
import { randomId } from "../util.js";
import { type StoreRpc, pushAs, requireApplied, rpcStoreFor } from "./writes.js";
import { scopeStore } from "./scopedStore.js";
import { Refusal, codeForStatus } from "../errors.js";

// Files on a task. Two ways in, one write (`tasks_attachment_add`):
//   - small content in the tool call (`text` or `base64`);
//   - a one-time upload token, for a file on the agent's machine: a model
//     cannot write a PDF out as base64.
// An agent reads an uploaded file's bytes with `tasks_attachment_get` (up to
// 10 MB; refused while agents are paused or before the device uploads it).
// An agent cannot delete a file. The server never fetches an address an agent
// names: a web page is a `url` reference.

/// Below the apps' own limit (MAX_ATTACHMENT_BYTES): the Worker holds the
/// bytes in memory here.
export const MAX_AGENT_FILE_BYTES = 10 * 1024 * 1024;
const TOKEN_PREFIX = "su1";
const TOKEN_TTL_S = 15 * 60;

/// A display name only: no path, no control characters, and no bidirectional
/// marks, which can hide a real extension.
const zFilename = z.string().trim().min(1).max(255)
  .refine((n) => !/[\u0000-\u001f\u007f/\\‎‏‪-‮⁦-⁩]/.test(n) && n !== "." && n !== "..",
    "a plain file name, no path");
/// Parameters (`; charset=utf-8`) are dropped.
const zContentType = z.string().max(200).transform((t) => t.split(";")[0].trim().toLowerCase())
  .refine((t) => /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/.test(t), "a MIME type, e.g. application/pdf");
const zFile = z.object({ taskId: zId, filename: zFilename, contentType: zContentType });
type FileInfo = z.infer<typeof zFile>;

export const zAttachmentArgs = {
  tasks_attachment_add: z.object({
    task_id: zId,
    filename: zFilename,
    content_type: zContentType,
    text: z.string().max(MAX_AGENT_FILE_BYTES).optional(),
    base64: z.string().max(Math.ceil(MAX_AGENT_FILE_BYTES / 3) * 4 + 4).optional(),
  }).refine((a) => a.text === undefined || a.base64 === undefined, "Pass text or base64, not both."),
  tasks_attachment_get: z.object({
    task_id: zId,
    attachment_id: zId,
  }),
};
export type AttachmentToolName = keyof typeof zAttachmentArgs;
export type AttachmentAddInput = z.infer<typeof zAttachmentArgs.tasks_attachment_add>;
export type AttachmentGetInput = z.infer<typeof zAttachmentArgs.tasks_attachment_get>;

export const ATTACHMENT_TOOLS: Tool[] = [
  {
    name: "tasks_attachment_add",
    title: "Attach a file",
    description:
      "Attach a file of up to 10 MB to a task. For text you wrote (Markdown, CSV, JSON), pass it in `text`. For a tiny binary, pass " +
      "`base64`. For a file on disk, pass neither: the reply has an upload URL and a one-time token, valid for 15 " +
      "minutes, and a curl command to send the file. Nothing is attached until that upload answers. Attach only what the user asked for " +
      "or what the task needs. For a web page or an email, use `refs` on tasks_update instead. Only the user can remove a file. " +
      "A free account adds no file (attachments_not_in_plan): put text in the task notes instead.",
    inputSchema: {
      type: "object",
      required: ["task_id", "filename", "content_type"],
      properties: {
        task_id: { type: "string", description: "Task id." },
        filename: { type: "string", minLength: 1, maxLength: 255, description: "Name with extension, e.g. quote.pdf. No path." },
        content_type: { type: "string", description: "MIME type, e.g. application/pdf, image/png, text/markdown." },
        text: { type: "string", description: "The whole file as text (UTF-8)." },
        base64: { type: "string", description: "The whole file as standard base64. Only for small files." },
      },
    },
    annotations: { title: "Attach a file", readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "tasks_attachment_get",
    title: "Read an attached file",
    description:
      "Read the bytes of a file attached to a task (up to 10 MB). Pass the `task_id` and the attachment `id` from `tasks_get`. " +
      "Returns MCP image content for `image/*`, text for `text/*` and `application/json`, and an embedded resource blob for other types. " +
      "Refused while agents are paused, when the file has not uploaded from its device yet (`not_uploaded`), or over 10 MB.",
    inputSchema: {
      type: "object",
      required: ["task_id", "attachment_id"],
      properties: {
        task_id: { type: "string", description: "Task id." },
        attachment_id: { type: "string", description: "Attachment id from tasks_get." },
      },
    },
    annotations: { title: "Read an attached file", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
];

/// A task's files as `tasks_get` shows them. Never the bytes.
export function attachmentsOut(rows: Row[]) {
  return rows.map((r) => ({
    id: r.id as string, filename: r.filename as string, contentType: r.contentType as string,
    byteCount: r.byteCount as number,
    // false: the bytes are only on the device that added the file.
    uploaded: typeof r.uploadedAt === "string",
  }));
}

type AttachmentStatus = 400 | 402 | 404 | 409 | 410 | 411 | 413 | 503;

/// A refusal in words, with the HTTP status the upload route answers.
/// An upload refused before the store saw it. The HTTP status picks the
/// envelope code (src/errors.ts).
export class AttachmentError extends Refusal {
  readonly status: AttachmentStatus;
  constructor(message: string, status: AttachmentStatus = 400) {
    super(codeForStatus(status), message);
    this.status = status;
  }
}

function decodeBase64(s: string): Uint8Array<ArrayBuffer> {
  try {
    return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  } catch {
    throw new AttachmentError("base64 is not valid base64.");
  }
}

function encodeBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

export type AttachmentContentItem =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string }
  | { type: "resource"; resource: { uri: string; mimeType: string; blob: string } };

/// Reads an uploaded attachment's bytes from R2 for `tasks_attachment_get` (#1662).
export async function getAttachment(
  env: Env,
  store: StoreRpc,
  userId: string,
  a: AttachmentGetInput,
): Promise<{ content: AttachmentContentItem[] }> {
  const pauseReason = await store.pauseRefusal();
  if (pauseReason) {
    throw new Refusal(
      pauseReason,
      pauseReason === "agent_paused"
        ? "This agent is paused. Only the user can resume it."
        : "Agents are paused. Only the user can unpause.",
    );
  }
  await requireTask(store, a.task_id);
  const rows = await store.readAttachments(a.task_id);
  const row = rows.find((r) => r.id === a.attachment_id);
  if (!row) throw new AttachmentError(`Attachment not found: ${a.attachment_id}`, 404);
  if (typeof row.uploadedAt !== "string") {
    throw new Refusal(
      "not_uploaded",
      "The file is only on the device that added it. It uploads at the next sync when the plan includes file sync.",
    );
  }
  const declaredBytes = typeof row.byteCount === "number" ? row.byteCount : 0;
  if (declaredBytes > MAX_AGENT_FILE_BYTES) {
    throw new AttachmentError("The file is over 10 MB.", 413);
  }
  const obj = await env.ATTACHMENTS.get(attachmentKey(userId, a.attachment_id));
  if (!obj) throw new AttachmentError(`Attachment not found: ${a.attachment_id}`, 404);
  const bytes = new Uint8Array(await obj.arrayBuffer());
  if (bytes.length > MAX_AGENT_FILE_BYTES) {
    throw new AttachmentError("The file is over 10 MB.", 413);
  }
  const filename = String(row.filename ?? a.attachment_id);
  const rawType = typeof row.contentType === "string" ? row.contentType : "application/octet-stream";
  const mimeType = rawType.split(";")[0].trim().toLowerCase() || "application/octet-stream";
  if (mimeType.startsWith("image/")) {
    return {
      content: [
        { type: "image", data: encodeBase64(bytes), mimeType },
        { type: "text", text: `${filename} (${bytes.length} bytes, ${mimeType})` },
      ],
    };
  }
  if (mimeType.startsWith("text/") || mimeType === "application/json") {
    return {
      content: [{ type: "text", text: new TextDecoder().decode(bytes) }],
    };
  }
  return {
    content: [
      {
        type: "resource",
        resource: {
          uri: `septena://tasks/${a.task_id}/attachments/${a.attachment_id}`,
          mimeType,
          blob: encodeBase64(bytes),
        },
      },
    ],
  };
}

async function requireTask(store: StoreRpc, taskId: string): Promise<void> {
  const r = await store.readTask(taskId);
  if (!r || r.task.kind === "heading") throw new AttachmentError(`Task not found: ${taskId}`, 404);
}

async function requireRoom(env: Env, store: StoreRpc, userId: string, length: number): Promise<void> {
  let plan: PlanState | null = null;
  try {
    plan = await planFor(env, userId);
  } catch (e) {
    if (planCheckFailed(env, userId, "attachment_upload", e, "closed") === "block") {
      throw new AttachmentError("Septena could not check this account's plan. Try again in a minute.", 503);
    }
  }
  const refused = await attachmentRefusal(env, userId, plan, length, () => store.attachmentBytes());
  if (refused) throw new AttachmentError(refused.breach.upsell ? upsellLine(refused.breach.upsell) : refused.error, 402);
}

/// Adds the row, then the bytes. The row goes first, so the store's rules
/// (stopped, paused, quota) refuse before anything is kept.
export async function storeFile(
  env: Env, store: StoreRpc, userId: string, actor: string, file: FileInfo, bytes: Uint8Array<ArrayBuffer>, id: string,
) {
  if (bytes.length === 0) throw new AttachmentError("The file is empty.");
  if (bytes.length > MAX_AGENT_FILE_BYTES) throw new AttachmentError("The file is over 10 MB.", 413);
  await requireTask(store, file.taskId);
  await requireRoom(env, store, userId, bytes.length);
  const existing = await store.readAttachments(file.taskId);
  const position = existing.reduce((max, r) => Math.max(max, typeof r.position === "number" ? r.position : 0), -1) + 1;
  const [pushed] = await pushAs(store, actor, [{
    op: "upsert", entity: "attachment", id,
    fields: {
      taskId: file.taskId, filename: file.filename, contentType: file.contentType, byteCount: bytes.length,
      position, createdAt: new Date().toISOString(),
    },
  }]);
  requireApplied(pushed, file.taskId);
  const key = attachmentKey(userId, id);
  let rev: number | null;
  try {
    await env.ATTACHMENTS.put(key, bytes);
    rev = await store.finishUpload(id, actor);
  } catch (e) {
    // No row without bytes.
    await pushAs(store, actor, [{ op: "delete", entity: "attachment", id }]).catch(() => {});
    await env.ATTACHMENTS.delete(key).catch(() => {});
    throw e;
  }
  if (rev === null) {
    await env.ATTACHMENTS.delete(key);
    throw new AttachmentError("The file was deleted while it was uploading.", 410);
  }
  return { attached: true, id, task_id: file.taskId, filename: file.filename, byteCount: bytes.length };
}

/// `family`: the agent's connection, carried in the upload token so the
/// later upload is checked against the same access (ADR 0096).
export async function addAttachment(env: Env, store: StoreRpc, userId: string, actor: string, a: AttachmentAddInput, family: string | null = null) {
  const file: FileInfo = { taskId: a.task_id, filename: a.filename, contentType: a.content_type };
  const id = `att-${randomId(12)}`;
  if (a.text !== undefined) return storeFile(env, store, userId, actor, file, new TextEncoder().encode(a.text), id);
  if (a.base64 !== undefined) return storeFile(env, store, userId, actor, file, decodeBase64(a.base64), id);
  await requireTask(store, file.taskId);
  await requireRoom(env, store, userId, 0);
  const token = await signClaims(env, TOKEN_PREFIX, { sub: userId, act: actor, ...(family ? { fam: family } : {}), id, ...file, exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_S });
  const url = `${env.API_PUBLIC_URL}/v1/agent/upload`;
  return {
    attached: false,
    upload: { method: "PUT", url, token, expiresInSeconds: TOKEN_TTL_S, maxBytes: MAX_AGENT_FILE_BYTES },
    command: `curl -sS -T <path> -H 'Authorization: Bearer ${token}' ${url}`,
  };
}

const zClaims = zFile.extend({ sub: z.string().min(1), act: z.string().startsWith("mcp:"), fam: z.string().min(1).max(128).optional(), id: zId });

/// `PUT /v1/agent/upload`. The token rides in the header, never in the URL:
/// URLs reach the logs. It names the attachment id, so it works once: a used
/// id has a row, live or deleted.
export async function agentUpload(c: Context<{ Bindings: Env }>): Promise<Response> {
  const header = c.req.header("Authorization") ?? "";
  const raw = header.startsWith("Bearer ") ? await verifyClaims(c.env, TOKEN_PREFIX, header.slice(7)) : null;
  const claims = zClaims.safeParse(raw);
  if (!claims.success) return c.json({ error: "The upload token is not valid or has expired. Call tasks_attachment_add again." }, 401);
  const { sub, act, fam, id, ...file } = claims.data;
  try {
    const length = Number(c.req.header("Content-Length") ?? NaN);
    if (!Number.isInteger(length) || length < 0) throw new AttachmentError("Send a Content-Length.", 411);
    if (length > MAX_AGENT_FILE_BYTES) throw new AttachmentError("The file is over 10 MB.", 413);
    const store = scopeStore(rpcStoreFor(c.env, sub), fam ?? null, null);
    if (await store.hasAttachment(id)) throw new AttachmentError("This upload token is used.", 409);
    return c.json(await storeFile(c.env, store, sub, act, file, new Uint8Array(await c.req.arrayBuffer()), id));
  } catch (e) {
    if (e instanceof AttachmentError) return c.json({ error: e.message }, e.status);
    // A store rule refused the agent (stopped, paused, quota).
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 403);
  }
}
