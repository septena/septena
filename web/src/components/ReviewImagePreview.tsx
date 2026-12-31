"use client";

import { useEffect, useRef, useState } from "react";
import { Paperclip, X } from "lucide-react";
import { DESIGN_TOKENS, registryText } from "@/lib/generated/registries";
import { REVIEW_ROW } from "@/lib/reviewRow";
import { isPreviewableImage } from "@/lib/reviewImage";
import type { AttachmentRow } from "@/lib/types";

interface CachedPreview {
  thumbUrl: string;
  fullBlob: Blob;
}

const MAX_CACHE_ENTRIES = 64;
const previewCache = new Map<string, CachedPreview>();
const inflightLoads = new Map<string, Promise<CachedPreview | null>>();

function getCachedPreview(id: string): CachedPreview | undefined {
  const hit = previewCache.get(id);
  if (!hit) return undefined;
  // Refresh LRU order.
  previewCache.delete(id);
  previewCache.set(id, hit);
  return hit;
}

function setCachedPreview(id: string, entry: CachedPreview): void {
  if (previewCache.has(id)) previewCache.delete(id);
  previewCache.set(id, entry);
  while (previewCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = previewCache.keys().next().value;
    if (!oldestKey) break;
    const evicted = previewCache.get(oldestKey);
    previewCache.delete(oldestKey);
    if (evicted) URL.revokeObjectURL(evicted.thumbUrl);
  }
}

async function decodeToDisplayUrl(blob: Blob, maxHeightPx: number): Promise<string | null> {
  const blobType = (blob.type || "").toLowerCase();
  if (blobType.includes("svg") || blobType.includes("html") || blobType.includes("xhtml")) {
    return null;
  }

  // Decode off the main thread via createImageBitmap and downscale to display pixel size.
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob);
      try {
        const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 3) : 1;
        const maxEdge = Math.round(Math.max(480, maxHeightPx) * dpr);
        const longest = Math.max(bitmap.width, bitmap.height);
        if (longest > maxEdge && typeof OffscreenCanvas !== "undefined") {
          const scale = maxEdge / longest;
          const width = Math.max(1, Math.round(bitmap.width * scale));
          const height = Math.max(1, Math.round(bitmap.height * scale));
          const canvas = new OffscreenCanvas(width, height);
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.drawImage(bitmap, 0, 0, width, height);
            const scaled = await canvas.convertToBlob({ type: "image/png" });
            return URL.createObjectURL(scaled);
          }
        }
      } finally {
        bitmap.close();
      }
      return URL.createObjectURL(blob);
    } catch {
      return null;
    }
  }

  return URL.createObjectURL(blob);
}

async function loadPreviewEntry(
  attachment: AttachmentRow,
  fetchBlob: (id: string) => Promise<Blob>,
  maxHeightPx: number,
): Promise<CachedPreview | null> {
  const cached = getCachedPreview(attachment.id);
  if (cached) return cached;

  const existing = inflightLoads.get(attachment.id);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const blob = await fetchBlob(attachment.id);
      if (!isPreviewableImage(blob.type || attachment.contentType, attachment.filename)) {
        return null;
      }
      const thumbUrl = await decodeToDisplayUrl(blob, maxHeightPx);
      if (!thumbUrl) return null;
      const entry: CachedPreview = { thumbUrl, fullBlob: blob };
      setCachedPreview(attachment.id, entry);
      return entry;
    } catch {
      return null;
    } finally {
      inflightLoads.delete(attachment.id);
    }
  })();

  inflightLoads.set(attachment.id, promise);
  return promise;
}

export interface ReviewImagePreviewProps {
  attachment: AttachmentRow;
  extraCount: number;
  lang: string;
  fetchBlob: (id: string) => Promise<Blob>;
  /** Called when tapping "+N" (or a fallback chip in Review) to open the task page. */
  onOpenTask?: () => void;
}

const PREVIEW_MAX_HEIGHT = DESIGN_TOKENS.reviewPreview.maxHeight;

export function ReviewImagePreview({
  attachment,
  extraCount,
  lang,
  fetchBlob,
  onOpenTask,
}: ReviewImagePreviewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const previewable = isPreviewableImage(attachment.contentType, attachment.filename);
  const isElsewhere = !attachment.uploadedAt;
  const cachedInitial = previewable ? getCachedPreview(attachment.id) ?? null : null;

  const [visible, setVisible] = useState(Boolean(cachedInitial));
  const [status, setStatus] = useState<"loading" | "loaded" | "fallback">(() => {
    if (!previewable || isElsewhere) return "fallback";
    return cachedInitial ? "loaded" : "loading";
  });
  const [entry, setEntry] = useState<CachedPreview | null>(cachedInitial);
  const [fullImageUrl, setFullImageUrl] = useState<string | null>(null);

  const accessibilityLabel = registryText(
    REVIEW_ROW.imagePreview.accessibilityLabel.format,
    lang,
    { name: attachment.filename },
  );

  useEffect(() => {
    if (!previewable || isElsewhere) {
      setStatus("fallback");
      setEntry(null);
      return;
    }
    const cached = getCachedPreview(attachment.id);
    if (cached) {
      setEntry(cached);
      setStatus("loaded");
      setVisible(true);
      return;
    }
    setEntry(null);
    setStatus("loading");
  }, [attachment.id, isElsewhere, previewable]);

  // Load bytes only once the preview enters the viewport.
  useEffect(() => {
    if (visible || !previewable || isElsewhere) return;
    const node = containerRef.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "120px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [visible, previewable, isElsewhere, attachment.id]);

  useEffect(() => {
    if (!visible || !previewable || isElsewhere || entry) return;
    let cancelled = false;
    void loadPreviewEntry(attachment, fetchBlob, PREVIEW_MAX_HEIGHT).then((loaded) => {
      if (cancelled) return;
      if (loaded) {
        setEntry(loaded);
        setStatus("loaded");
      } else {
        setStatus("fallback");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [visible, previewable, isElsewhere, entry, attachment, fetchBlob]);

  useEffect(() => {
    if (!fullImageUrl) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setFullImageUrl(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      URL.revokeObjectURL(fullImageUrl);
    };
  }, [fullImageUrl]);

  const openFullImage = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!entry) return;
    setFullImageUrl(URL.createObjectURL(entry.fullBlob));
  };

  if (status === "fallback") {
    return (
      <div
        ref={containerRef}
        onClick={(e) => {
          if (!onOpenTask) return;
          e.stopPropagation();
          onOpenTask();
        }}
        className={`mt-2 flex w-full items-center gap-2 rounded-[10px] bg-[var(--bg-hover)] px-2.5 py-2 text-xs text-[var(--text-secondary)] ${
          onOpenTask ? "cursor-pointer hover:text-[var(--text-primary)]" : ""
        }`}
        aria-label={accessibilityLabel}
      >
        <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{attachment.filename}</span>
        {extraCount > 0 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenTask?.();
            }}
            onKeyDown={(e) => e.stopPropagation()}
            className="shrink-0 rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)]"
          >
            +{extraCount}
          </button>
        )}
      </div>
    );
  }

  return (
    <>
      <div
        ref={containerRef}
        style={{ height: PREVIEW_MAX_HEIGHT }}
        className="relative mt-2 flex w-full items-center justify-center overflow-hidden rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-hover)]"
      >
        {status === "loaded" && entry ? (
          <button
            type="button"
            onClick={openFullImage}
            onKeyDown={(e) => e.stopPropagation()}
            aria-label={accessibilityLabel}
            className="flex h-full w-full cursor-zoom-in items-center justify-center"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={entry.thumbUrl}
              alt={accessibilityLabel}
              decoding="async"
              className="max-h-full max-w-full object-contain"
              onError={() => setStatus("fallback")}
            />
          </button>
        ) : (
          <div
            aria-label={accessibilityLabel}
            className="h-5 w-5 animate-pulse rounded-full bg-[var(--border-subtle)]"
          />
        )}

        {extraCount > 0 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenTask?.();
            }}
            onKeyDown={(e) => e.stopPropagation()}
            className="absolute right-2 bottom-2 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-black/85"
          >
            +{extraCount}
          </button>
        )}
      </div>

      {fullImageUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={accessibilityLabel}
          onClick={(e) => {
            e.stopPropagation();
            setFullImageUrl(null);
          }}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/80 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative flex max-h-full max-w-full flex-col items-center gap-3"
          >
            <div className="flex w-full items-center justify-between gap-4 text-xs text-white/90">
              <span className="truncate">{attachment.filename}</span>
              <button
                type="button"
                onClick={() => setFullImageUrl(null)}
                aria-label={registryText("Close", lang)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={fullImageUrl}
              alt={accessibilityLabel}
              className="max-h-[85vh] max-w-[92vw] rounded-lg object-contain"
            />
          </div>
        </div>
      )}
    </>
  );
}
