// Web Share Target payload normalization and Service Worker hand-off store.
//
// `public/sw.js` intercepts POST /share-target (multipart/form-data), stores
// the payload and materialized File blobs in IndexedDB (`septena-share-target-v1`),
// and redirects to `/?share_target=<id>`. The app consumes the record once it
// opens and feeds it into Quick Add (`addedVia: "share"`). Backwards-compatible
// GET query params (`?share_title=&share_text=&share_url=`) go through the same
// normalizer.

export const SHARE_TARGET_PATH = "/share-target";
export const SHARE_TARGET_QUERY_PARAM = "share_target";
export const SHARE_DB_NAME = "septena-share-target-v1";
export const SHARE_STORE_NAME = "shares";
export const SHARE_TTL_MS = 24 * 60 * 60 * 1000;

export const SHARE_TITLE_FIELD = "share_title";
export const SHARE_TEXT_FIELD = "share_text";
export const SHARE_URL_FIELD = "share_url";
export const SHARE_FILE_FIELD = "share_files";

export interface StoredShareFile {
  name: string;
  type: string;
  lastModified: number;
  blob: Blob;
}

export interface StoredSharePayload {
  id: string;
  createdAt: number;
  title: string;
  text: string;
  url: string;
  files: StoredShareFile[];
}

export interface RawSharePayload {
  title?: string | null;
  text?: string | null;
  url?: string | null;
  files?: readonly File[] | null;
}

export interface NormalizedSharePayload {
  title: string;
  notes: string;
  referenceUrl?: string;
  referenceTitle?: string;
  files: File[];
}

const EMBEDDED_URL_PATTERN = /https?:\/\/[^\s<>"']+/i;

function trimTrailingUrlPunctuation(raw: string): string {
  let out = raw;
  while (out.length > 0) {
    const last = out[out.length - 1];
    if (last === "." || last === "," || last === ";" || last === ":" || last === "!" || last === "?" || last === "'" || last === '"') {
      out = out.slice(0, -1);
      continue;
    }
    if (last === ")" && countChar(out, "(") < countChar(out, ")")) {
      out = out.slice(0, -1);
      continue;
    }
    if (last === "]" && countChar(out, "[") < countChar(out, "]")) {
      out = out.slice(0, -1);
      continue;
    }
    if (last === "}" && countChar(out, "{") < countChar(out, "}")) {
      out = out.slice(0, -1);
      continue;
    }
    break;
  }
  return out;
}

function countChar(text: string, ch: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === ch) n++;
  }
  return n;
}

/** Validates a standalone HTTP(S) URL string (no internal whitespace). */
export function parseValidHttpUrl(candidate: string | null | undefined): string | null {
  const trimmed = (candidate ?? "").trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!parsed.hostname) return null;
    return trimmed;
  } catch {
    return null;
  }
}

/** Finds the first valid HTTP(S) URL embedded in free text. */
export function findFirstHttpUrl(text: string | null | undefined): string | null {
  const raw = text ?? "";
  const match = EMBEDDED_URL_PATTERN.exec(raw);
  if (!match) return null;
  const cleaned = trimTrailingUrlPunctuation(match[0]);
  return parseValidHttpUrl(cleaned);
}

/** Host label used as a fallback task title when a shared URL has no title. */
export function urlHostTitle(urlString: string): string {
  try {
    const parsed = new URL(urlString);
    return parsed.hostname.replace(/^www\./i, "");
  } catch {
    return urlString;
  }
}

/** Fallback task title derived from a shared file's name. */
export function fileNameToTitle(filename: string): string {
  const trimmed = filename.trim();
  if (!trimmed) return "";
  const lastDot = trimmed.lastIndexOf(".");
  if (lastDot > 0) {
    const ext = trimmed.slice(lastDot + 1);
    if (/^[A-Za-z0-9]{1,10}$/.test(ext)) {
      return trimmed.slice(0, lastDot);
    }
  }
  return trimmed;
}

function stripUrlFromSharedText(text: string, url: string, title: string): string {
  if (!text) return "";
  if (text === url) return "";
  if (title && (text === `${title} ${url}` || text === `${title}\n${url}` || text === `${title} - ${url}`)) {
    return "";
  }
  const lines = text.split(/\r?\n/);
  const filtered = lines.filter((line) => line.trim() !== url);
  const joined = filtered.join("\n").trim();
  if (title && joined === title) return "";
  return joined;
}

function filterValidFiles(files: readonly File[] | null | undefined): File[] {
  if (!files || files.length === 0) return [];
  return files.filter((file) => Boolean(file) && (file.size > 0 || Boolean(file.name?.trim())));
}

/**
 * Normalizes a Web Share Target payload (from multipart POST or legacy GET
 * query params) into Quick Add fields:
 * - A shared URL (explicit `url` or extracted from `text`) becomes a task reference.
 * - Task title comes from `title`, else the URL host, else the first line of `text`,
 *   else the first shared file's name.
 * - Remaining shared text becomes task notes (without duplicating title or bare URL).
 * - Shared files are kept for upload through the web attachment path.
 */
export function normalizeSharePayload(raw: RawSharePayload): NormalizedSharePayload | null {
  const rawTitle = (raw.title ?? "").trim();
  const rawText = (raw.text ?? "").trim();
  const rawUrl = (raw.url ?? "").trim();
  const files = filterValidFiles(raw.files);

  if (!rawTitle && !rawText && !rawUrl && files.length === 0) {
    return null;
  }

  let referenceUrl: string | undefined;
  let remainingText = rawText;

  const explicitUrl = parseValidHttpUrl(rawUrl);
  const bareTextUrl = parseValidHttpUrl(rawText);

  if (explicitUrl) {
    referenceUrl = explicitUrl;
    remainingText = stripUrlFromSharedText(rawText, explicitUrl, rawTitle);
  } else if (bareTextUrl) {
    referenceUrl = bareTextUrl;
    remainingText = "";
  } else {
    const embeddedUrl = findFirstHttpUrl(rawText);
    if (embeddedUrl) {
      referenceUrl = embeddedUrl;
      remainingText = stripUrlFromSharedText(rawText, embeddedUrl, rawTitle);
    }
  }

  if (rawTitle && remainingText === rawTitle) {
    remainingText = "";
  }

  let title = "";
  let notes = "";

  if (rawTitle) {
    title = rawTitle;
    notes = remainingText;
  } else if (referenceUrl) {
    title = urlHostTitle(referenceUrl);
    notes = remainingText;
  } else if (remainingText) {
    const lines = remainingText.split(/\r?\n/);
    const firstNonEmptyIdx = lines.findIndex((line) => line.trim().length > 0);
    if (firstNonEmptyIdx !== -1) {
      title = lines[firstNonEmptyIdx].trim();
      notes = lines.slice(firstNonEmptyIdx + 1).join("\n").trim();
    }
  } else if (files.length > 0) {
    title = fileNameToTitle(files[0].name);
  }

  const referenceTitle = referenceUrl ? rawTitle || urlHostTitle(referenceUrl) : undefined;

  return {
    title,
    notes,
    ...(referenceUrl ? { referenceUrl, referenceTitle } : {}),
    files,
  };
}

/** Parses backwards-compatible GET query params (`?share_title=&share_text=&share_url=`). */
export function parseShareSearchParams(search: string): NormalizedSharePayload | null {
  if (!search) return null;
  const params = new URLSearchParams(search);
  return normalizeSharePayload({
    title: params.get(SHARE_TITLE_FIELD),
    text: params.get(SHARE_TEXT_FIELD),
    url: params.get(SHARE_URL_FIELD),
  });
}

/** Extracts raw share fields and files from a `multipart/form-data` FormData object. */
export function parseShareFormData(formData: FormData): RawSharePayload {
  const rawTitle = formData.get(SHARE_TITLE_FIELD);
  const rawText = formData.get(SHARE_TEXT_FIELD);
  const rawUrl = formData.get(SHARE_URL_FIELD);
  const files: File[] = [];
  for (const entry of formData.getAll(SHARE_FILE_FIELD)) {
    if (typeof entry !== "string" && entry && (entry.size > 0 || Boolean(entry.name?.trim()))) {
      files.push(entry);
    }
  }
  return {
    title: typeof rawTitle === "string" ? rawTitle : "",
    text: typeof rawText === "string" ? rawText : "",
    url: typeof rawUrl === "string" ? rawUrl : "",
    files,
  };
}

/** Normalizes a `multipart/form-data` FormData share submission directly. */
export function normalizeShareFormData(formData: FormData): NormalizedSharePayload | null {
  return normalizeSharePayload(parseShareFormData(formData));
}

/** Rebuilds `File` instances from records stored in the SW IndexedDB hand-off store. */
export function reconstructSharedFiles(storedFiles: readonly StoredShareFile[] | null | undefined): File[] {
  if (!storedFiles || storedFiles.length === 0) return [];
  const out: File[] = [];
  for (const item of storedFiles) {
    if (!item?.blob) continue;
    const name = item.name || "attachment";
    const type = item.type || item.blob.type || "application/octet-stream";
    const lastModified = typeof item.lastModified === "number" ? item.lastModified : Date.now();
    out.push(new File([item.blob], name, { type, lastModified }));
  }
  return out;
}

function openShareDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SHARE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SHARE_STORE_NAME)) {
        db.createObjectStore(SHARE_STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open share target store"));
  });
}

/**
 * Reads and removes a pending share payload persisted by `public/sw.js` in
 * IndexedDB, reconstructing any shared files and normalizing the payload.
 */
export async function consumePendingSharePayload(id: string): Promise<NormalizedSharePayload | null> {
  if (!id || typeof indexedDB === "undefined") return null;
  let db: IDBDatabase | null = null;
  try {
    db = await openShareDb();
    const record = await new Promise<StoredSharePayload | undefined>((resolve, reject) => {
      const tx = db!.transaction([SHARE_STORE_NAME], "readwrite");
      const store = tx.objectStore(SHARE_STORE_NAME);
      let found: StoredSharePayload | undefined;

      const getReq = store.get(id);
      getReq.onsuccess = () => {
        found = getReq.result as StoredSharePayload | undefined;
        if (found) store.delete(id);
      };

      const cutoff = Date.now() - SHARE_TTL_MS;
      const cursorReq = store.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) return;
        const val = cursor.value as Partial<StoredSharePayload> | undefined;
        if (val?.id !== id && typeof val?.createdAt === "number" && val.createdAt < cutoff) {
          cursor.delete();
        }
        cursor.continue();
      };

      tx.oncomplete = () => resolve(found);
      tx.onerror = () => reject(tx.error ?? new Error("Failed to read share target payload"));
      tx.onabort = () => reject(tx.error ?? new Error("Share target read aborted"));
    });

    if (!record) return null;
    const files = reconstructSharedFiles(record.files);
    return normalizeSharePayload({
      title: record.title,
      text: record.text,
      url: record.url,
      files,
    });
  } catch {
    return null;
  } finally {
    db?.close();
  }
}
