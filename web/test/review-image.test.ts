import assert from "node:assert/strict";
import test from "node:test";
import { isPreviewableImage, pickReviewImage } from "../src/lib/reviewImage.ts";
import type { AttachmentRow } from "../src/lib/types.ts";

const att = (fields: Partial<AttachmentRow> & Pick<AttachmentRow, "id" | "filename" | "contentType">): AttachmentRow => ({
  taskId: "t1",
  byteCount: 1024,
  position: 0,
  createdAt: "2026-12-27T10:00:00Z",
  ...fields,
});

test("returns null when there are no attachments or no previewable images", () => {
  assert.equal(pickReviewImage([]), null);
  assert.equal(
    pickReviewImage([
      att({ id: "1", filename: "report.pdf", contentType: "application/pdf" }),
      att({ id: "2", filename: "notes.txt", contentType: "text/plain" }),
    ]),
    null,
  );
});

test("picks the newest image attachment and counts extra images for +N", () => {
  const picked = pickReviewImage([
    att({ id: "a", filename: "old.png", contentType: "image/png", createdAt: "2026-12-27T08:00:00Z", position: 0 }),
    att({ id: "b", filename: "spec.pdf", contentType: "application/pdf", createdAt: "2026-12-27T12:00:00Z", position: 1 }),
    att({ id: "c", filename: "newest.jpg", contentType: "image/jpeg", createdAt: "2026-12-27T11:00:00Z", position: 2 }),
    att({ id: "d", filename: "mid.webp", contentType: "image/webp", createdAt: "2026-12-27T09:00:00Z", position: 3 }),
  ]);
  assert.ok(picked);
  assert.equal(picked.attachment.id, "c");
  assert.equal(picked.extraCount, 2);
});

test("breaks equal timestamp ties by higher position", () => {
  const picked = pickReviewImage([
    att({ id: "a", filename: "first.png", contentType: "image/png", createdAt: "2026-12-27T10:00:00Z", position: 0 }),
    att({ id: "b", filename: "second.png", contentType: "image/png", createdAt: "2026-12-27T10:00:00Z", position: 1 }),
  ]);
  assert.ok(picked);
  assert.equal(picked.attachment.id, "b");
  assert.equal(picked.extraCount, 1);
});

test("skips SVG and HTML files regardless of contentType or extension", () => {
  const blocked: AttachmentRow[] = [
    att({ id: "s1", filename: "diagram.svg", contentType: "image/svg+xml", createdAt: "2026-12-27T12:00:00Z" }),
    att({ id: "s2", filename: "icon.svg", contentType: "public.svg-image", createdAt: "2026-12-27T12:01:00Z" }),
    att({ id: "s3", filename: "spoof.svg", contentType: "image/png", createdAt: "2026-12-27T12:02:00Z" }),
    att({ id: "h1", filename: "preview.html", contentType: "text/html", createdAt: "2026-12-27T12:03:00Z" }),
    att({ id: "h2", filename: "spoof.htm", contentType: "image/jpeg", createdAt: "2026-12-27T12:04:00Z" }),
    att({ id: "h3", filename: "doc.xhtml", contentType: "application/xhtml+xml", createdAt: "2026-12-27T12:05:00Z" }),
  ];
  for (const row of blocked) {
    assert.equal(isPreviewableImage(row.contentType, row.filename), false);
  }
  assert.equal(pickReviewImage(blocked), null);

  const picked = pickReviewImage([
    ...blocked,
    att({ id: "ok", filename: "shot.png", contentType: "public.png", createdAt: "2026-12-27T09:00:00Z" }),
  ]);
  assert.ok(picked);
  assert.equal(picked.attachment.id, "ok");
  assert.equal(picked.extraCount, 0);
});

test("ignores soft-deleted attachments and supports UTIs and fallback extensions", () => {
  const picked = pickReviewImage([
    att({ id: "del", filename: "gone.png", contentType: "image/png", createdAt: "2026-12-27T12:00:00Z", deletedAt: "2026-12-27T12:05:00Z" }),
    att({ id: "uti", filename: "photo.heic", contentType: "public.heic", createdAt: "2026-12-27T09:00:00Z" }),
    att({ id: "bin", filename: "screen.png", contentType: "application/octet-stream", createdAt: "2026-12-27T10:00:00Z" }),
  ]);
  assert.ok(picked);
  assert.equal(picked.attachment.id, "bin");
  assert.equal(picked.extraCount, 1);
});
