import type { Context } from "hono";
import type { Env } from "../env.js";
import { logEvent, randomId } from "../util.js";
import { accountStoreFor } from "../store/AccountStore.js";
import { projectStoreFor } from "../store/ProjectStore.js";
import {
  MAX_AVATAR_PHOTO_BYTES,
  avatarPhotoKey,
  avatarColor,
  defaultAvatar,
  publicAvatar,
  sniffAvatarImage,
  zAvatarPatchBody,
  type Avatar,
  type StoredAvatar,
} from "../store/avatar.js";
import { storeFor } from "./session.js";

// The account and its avatar (#857, src/store/avatar.ts). Mounted under
// /v1/account behind requireUser. Every plan has an avatar, the free one too.
//
// The client crops the photo to a square of `surfaces.json` `avatar.photoSize`
// pixels before it uploads. The server checks the type and the size and keeps
// one object per account: a new photo, an emoji, initials or DELETE remove the
// one before. Reads go to the owner here and to the members of a shared
// project through `GET /v1/shares/:id/members/:member/avatar` (shares.ts).

type Ctx = Context<{ Bindings: Env; Variables: { userId: string } }>;

export { zAvatarPatchBody };

const noStore = { "Cache-Control": "no-store" };

/// Reads the user's avatar from their TaskStore, falling back once to any
/// legacy row in AccountStore and migrating it into TaskStore (ADR 0074 §3).
export async function readAvatar(env: Env, userId: string): Promise<StoredAvatar> {
  const store = storeFor(env, userId);
  const stored = await store.getStoredAvatar();
  if (stored) return stored;
  const legacy = await accountStoreFor(env)?.getStoredAvatar(userId);
  if (legacy) {
    await store.setAvatar(legacy);
    return legacy;
  }
  return defaultAvatar();
}

/// Copies legacy avatar rows from AccountStore into each account's TaskStore.
/// Safe to repeat; never overwrites a newer avatar in TaskStore.
export async function backfillAvatars(
  env: Env,
  batchSize = 100,
  afterUserId = "",
): Promise<{ migrated: number; lastUserId: string; remaining: boolean }> {
  const accounts = accountStoreFor(env);
  if (!accounts) return { migrated: 0, lastUserId: afterUserId, remaining: false };
  const rows = await accounts.listAvatarRows(afterUserId, batchSize + 1);
  const remaining = rows.length > batchSize;
  const batch = remaining ? rows.slice(0, batchSize) : rows;
  let migrated = 0;
  for (const { userId, avatar } of batch) {
    await storeFor(env, userId).setAvatar(avatar);
    migrated += 1;
  }
  const lastUserId = batch.length ? batch[batch.length - 1].userId : afterUserId;
  return { migrated, lastUserId, remaining };
}

/// Shows the avatar in every shared project of the account. A failure leaves
/// the old avatar there until the next change; it never fails the write.
export async function spreadAvatar(env: Env, userId: string, avatar: Avatar): Promise<void> {
  try {
    const shares = await storeFor(env, userId).listShares();
    await Promise.all(shares.map((s) => projectStoreFor(env, s.id).setMemberAvatar(userId, avatar)));
  } catch (e) {
    logEvent("avatar_spread_failed", { userId, error: String(e) });
  }
}

/// Saves `next` and cleans up the photo it let go of.
async function save(c: Ctx, next: StoredAvatar): Promise<Response> {
  const userId = c.get("userId");
  const result = await storeFor(c.env, userId).setAvatar(next);
  if (result.replacedPhotoKey) await c.env.ATTACHMENTS.delete(result.replacedPhotoKey);
  const avatar = publicAvatar(result.avatar);
  if (result.applied) c.executionCtx.waitUntil(spreadAvatar(c.env, userId, avatar));
  return c.json({ avatar, applied: result.applied }, 200, noStore);
}

export async function getAccount(c: Ctx) {
  const userId = c.get("userId");
  const avatar = publicAvatar(await readAvatar(c.env, userId));
  return c.json({ userId, avatar }, 200, noStore);
}

/// Initials or an emoji, from JSON. These also work offline: the client
/// keeps the edit and sends it later with the time it was made.
export async function patchAvatar(c: Ctx) {
  const parsed = zAvatarPatchBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_request", issues: parsed.error.issues.slice(0, 5) }, 400);
  const input = parsed.data;
  const userId = c.get("userId");
  const current = await readAvatar(c.env, userId);
  const initials = input.initials === undefined ? current.initials : input.initials || undefined;
  const next: StoredAvatar = {
    kind: input.kind,
    color: input.color ?? current.color,
    updatedAt: Math.min(input.updatedAt ?? Date.now(), Date.now()),
  };
  if (initials) next.initials = initials;
  if (input.kind === "emoji") next.emoji = input.emoji;
  return save(c, next);
}

/// A photo: the bytes are the body, JPEG, PNG or HEIC, up to 256 KB.
export async function putAvatarPhoto(c: Ctx) {
  const declared = c.req.header("Content-Length");
  if (declared !== undefined && Number(declared) > MAX_AVATAR_PHOTO_BYTES) {
    return c.json({ error: "too_large", max: MAX_AVATAR_PHOTO_BYTES }, 413);
  }
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (bytes.byteLength > MAX_AVATAR_PHOTO_BYTES) return c.json({ error: "too_large", max: MAX_AVATAR_PHOTO_BYTES }, 413);
  if (bytes.byteLength === 0) return c.json({ error: "empty_body" }, 400);
  const contentType = sniffAvatarImage(bytes);
  if (!contentType) return c.json({ error: "unsupported_type", accepted: ["image/jpeg", "image/png", "image/heic"] }, 415);
  const userId = c.get("userId");
  const key = avatarPhotoKey(userId, `p${randomId(12)}`);
  await c.env.ATTACHMENTS.put(key, bytes, { httpMetadata: { contentType } });
  const current = await readAvatar(c.env, userId);
  const next: StoredAvatar = { kind: "photo", color: current.color, photoKey: key, updatedAt: Date.now() };
  if (current.initials) next.initials = current.initials;
  return save(c, next);
}

/// Back to initials. The photo object goes.
export async function deleteAvatar(c: Ctx) {
  const userId = c.get("userId");
  const current = await readAvatar(c.env, userId);
  const next: StoredAvatar = { ...defaultAvatar(), color: avatarColor(current.color), updatedAt: Date.now() };
  if (current.initials) next.initials = current.initials;
  return save(c, next);
}

/// Streams the photo of `userId`, or 404 when the avatar is not a photo.
export async function avatarPhotoResponse(env: Env, userId: string): Promise<Response> {
  const avatar = await readAvatar(env, userId);
  const obj = avatar.kind === "photo" && avatar.photoKey ? await env.ATTACHMENTS.get(avatar.photoKey) : null;
  if (!obj) return Response.json({ error: "not_found" }, { status: 404, headers: noStore });
  return new Response(obj.body, {
    headers: {
      "Content-Type": obj.httpMetadata?.contentType ?? "application/octet-stream",
      "Content-Length": String(obj.size),
      // The URL carries the photo id (`?v=`), so a new photo is a new URL.
      "Cache-Control": "private, max-age=86400",
    },
  });
}

export async function getOwnAvatarPhoto(c: Ctx) {
  return avatarPhotoResponse(c.env, c.get("userId"));
}
