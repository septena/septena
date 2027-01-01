// Minimal offline app-shell Service Worker (docs/WEB_CLIENT_SPEC.md §6).
// Caches the static shell and WASM core so the app opens and queues writes
// while offline. Never caches or intercepts api.septena.app traffic.
// Also intercepts Web Share Target POSTs (/share-target) and hands off shared
// text, links, and files via IndexedDB before redirecting to the capture screen.

const CACHE_NAME = "septena-web-shell-v3";
const SHARE_TARGET_PATH = "/share-target";
const SHARE_DB_NAME = "septena-share-target-v1";
const SHARE_STORE_NAME = "shares";
const SHARE_TTL_MS = 24 * 60 * 60 * 1000;

const SHELL_URLS = [
  "/",
  "/manifest.webmanifest",
  "/icon.svg",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
  "/apple-touch-icon.png",
];

function openShareDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SHARE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SHARE_STORE_NAME)) {
        db.createObjectStore(SHARE_STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Failed to open share target store"));
  });
}

async function storeSharePayload(payload) {
  const db = await openShareDb();
  try {
    const tx = db.transaction([SHARE_STORE_NAME], "readwrite");
    const store = tx.objectStore(SHARE_STORE_NAME);
    const cutoff = Date.now() - SHARE_TTL_MS;
    const cursorReq = store.openCursor();
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor) return;
      if (typeof cursor.value?.createdAt === "number" && cursor.value.createdAt < cutoff) {
        cursor.delete();
      }
      cursor.continue();
    };
    store.put(payload);
    await new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("Failed to store share payload"));
      tx.onabort = () => reject(tx.error || new Error("Share payload transaction aborted"));
    });
  } finally {
    db.close();
  }
}

async function handleShareTargetPost(request) {
  let title = "";
  let text = "";
  let url = "";
  const files = [];

  try {
    const formData = await request.formData();
    const rawTitle = formData.get("share_title");
    const rawText = formData.get("share_text");
    const rawUrl = formData.get("share_url");
    if (typeof rawTitle === "string") title = rawTitle;
    if (typeof rawText === "string") text = rawText;
    if (typeof rawUrl === "string") url = rawUrl;

    for (const entry of formData.getAll("share_files")) {
      if (!entry || typeof entry === "string" || typeof entry.arrayBuffer !== "function") continue;
      if (entry.size === 0 && !entry.name) continue;
      const buf = await entry.arrayBuffer();
      const type = entry.type || "application/octet-stream";
      files.push({
        name: entry.name || "attachment",
        type,
        lastModified: typeof entry.lastModified === "number" ? entry.lastModified : Date.now(),
        blob: new Blob([buf], { type }),
      });
    }
  } catch {
    return Response.redirect("/", 303);
  }

  if (!title.trim() && !text.trim() && !url.trim() && files.length === 0) {
    return Response.redirect("/", 303);
  }

  const id =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  try {
    await storeSharePayload({
      id,
      createdAt: Date.now(),
      title,
      text,
      url,
      files,
    });
    return Response.redirect(`/?share_target=${encodeURIComponent(id)}`, 303);
  } catch {
    // Fall back to query params so links and text still open if IndexedDB is unavailable.
    const params = new URLSearchParams();
    if (title) params.set("share_title", title);
    if (text) params.set("share_text", text);
    if (url) params.set("share_url", url);
    const qs = params.toString();
    return Response.redirect(qs ? `/?${qs}` : "/", 303);
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_URLS)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "CLEAR_SHELL_CACHE") {
    event.waitUntil(caches.delete(CACHE_NAME));
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  // Only handle same-origin requests; never touch API requests.
  if (url.origin !== self.location.origin) return;

  if (req.method === "POST" && url.pathname === SHARE_TARGET_PATH) {
    event.respondWith(handleShareTargetPost(req));
    return;
  }

  if (req.method !== "GET") return;

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put("/", copy));
          }
          return res;
        })
        .catch(() => caches.match("/").then((cached) => cached || Response.error())),
    );
    return;
  }

  // Immutable Next.js chunks & WASM: cache-first, populate on miss.
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/wasm/")) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return res;
        });
      }),
    );
    return;
  }

  // Everything else same-origin: network-first with cache fallback.
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((cached) => cached || Response.error())),
  );
});
