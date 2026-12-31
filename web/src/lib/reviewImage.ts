import type { AttachmentRow } from "./types.ts";

// Shared Review attached-image pick rule (docs/REVIEW_SPEC.md §2.1, #1915).
// Matches `ReviewImagePicker` in Swift (`SeptenaCore/ReviewImagePicker.swift`)
// and Kotlin (`android/core/src/main/kotlin/app/septena/core/ReviewImagePicker.kt`).

export interface ReviewImagePick {
  attachment: AttachmentRow;
  extraCount: number;
}

const BLOCKED_EXTENSIONS = new Set([
  "svg",
  "svgz",
  "html",
  "htm",
  "xhtml",
  "shtml",
  "mhtml",
]);

const FALLBACK_RASTER_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "heic",
  "heif",
  "bmp",
  "tif",
  "tiff",
  "avif",
]);

const KNOWN_RASTER_UTIS = new Set([
  "public.image",
  "public.png",
  "public.jpeg",
  "public.jpeg-2000",
  "public.heic",
  "public.heif",
  "public.tiff",
  "public.bmp",
  "public.webp",
  "org.webmproject.webp",
  "com.compuserve.gif",
  "com.microsoft.bmp",
  "com.microsoft.ico",
  "com.apple.icns",
  "public.camera-raw-image",
  "public.avif",
]);

function normalizedContentType(raw: string | null | undefined): string {
  const trimmed = (raw ?? "").trim().toLowerCase();
  const semi = trimmed.indexOf(";");
  return semi >= 0 ? trimmed.slice(0, semi).trim() : trimmed;
}

function normalizedExtension(filename: string | null | undefined): string {
  const trimmed = (filename ?? "").trim();
  const dot = trimmed.lastIndexOf(".");
  if (dot <= 0 || dot === trimmed.length - 1) return "";
  return trimmed.slice(dot + 1).toLowerCase();
}

/**
 * True when the attachment has a safe raster image type.
 * Always returns false for SVG and HTML (by contentType or filename extension).
 */
export function isPreviewableImage(
  contentType: string | null | undefined,
  filename: string | null | undefined,
): boolean {
  const ext = normalizedExtension(filename);
  if (BLOCKED_EXTENSIONS.has(ext)) return false;

  const type = normalizedContentType(contentType);
  if (type.includes("svg") || type.includes("html") || type.includes("xhtml")) {
    return false;
  }

  if (type.startsWith("image/")) return true;
  if (KNOWN_RASTER_UTIS.has(type)) return true;

  if (
    type === "" ||
    type === "application/octet-stream" ||
    type === "public.data" ||
    type === "public.item"
  ) {
    return FALLBACK_RASTER_EXTENSIONS.has(ext);
  }

  return false;
}

function parseTimestamp(iso: string | null | undefined): number {
  if (!iso) return Number.NEGATIVE_INFINITY;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

/**
 * Picks the newest previewable image attachment (excluding SVG and HTML)
 * and returns how many other previewable image attachments exist (`+N`).
 */
export function pickReviewImage(
  attachments: readonly AttachmentRow[],
): ReviewImagePick | null {
  const images = attachments.filter(
    (att) => !att.deletedAt && isPreviewableImage(att.contentType, att.filename),
  );
  if (images.length === 0) return null;

  let newest = images[0];
  let newestTs = parseTimestamp(newest.createdAt);
  let newestPos = newest.position ?? 0;

  for (let i = 1; i < images.length; i += 1) {
    const candidate = images[i];
    const ts = parseTimestamp(candidate.createdAt);
    const pos = candidate.position ?? 0;
    const isNewer =
      ts > newestTs ||
      (ts === newestTs &&
        (pos > newestPos || (pos === newestPos && candidate.id > newest.id)));
    if (isNewer) {
      newest = candidate;
      newestTs = ts;
      newestPos = pos;
    }
  }

  return { attachment: newest, extraCount: images.length - 1 };
}
