import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  SHARE_FILE_FIELD,
  SHARE_TEXT_FIELD,
  SHARE_TITLE_FIELD,
  SHARE_URL_FIELD,
  fileNameToTitle,
  normalizeShareFormData,
  normalizeSharePayload,
  parseShareFormData,
  parseShareSearchParams,
  reconstructSharedFiles,
  urlHostTitle,
} from "../src/lib/shareTarget.ts";

describe("web share target payload normalization", () => {
  it("turns a shared page with title and url into title + reference with empty notes", () => {
    const result = normalizeSharePayload({
      title: "Designing Calm Tools",
      text: "",
      url: "https://example.com/articles/calm-tools",
    });

    assert.deepEqual(result, {
      title: "Designing Calm Tools",
      notes: "",
      referenceUrl: "https://example.com/articles/calm-tools",
      referenceTitle: "Designing Calm Tools",
      files: [],
    });
  });

  it("falls back to URL host (stripping www.) when a URL is shared without a title", () => {
    const result = normalizeSharePayload({
      url: "https://www.nytimes.com/2026/12/01/world/story.html",
    });

    assert.deepEqual(result, {
      title: "nytimes.com",
      notes: "",
      referenceUrl: "https://www.nytimes.com/2026/12/01/world/story.html",
      referenceTitle: "nytimes.com",
      files: [],
    });
  });

  it("extracts a bare URL sent in text (Android Chrome pattern) without duplicating it into notes", () => {
    const withTitle = normalizeSharePayload({
      title: "Septena Issue",
      text: "https://github.com/septena/septena/issues/1545",
      url: "",
    });
    assert.deepEqual(withTitle, {
      title: "Septena Issue",
      notes: "",
      referenceUrl: "https://github.com/septena/septena/issues/1545",
      referenceTitle: "Septena Issue",
      files: [],
    });

    const withoutTitle = normalizeSharePayload({
      text: "https://www.septena.app/changelog",
    });
    assert.deepEqual(withoutTitle, {
      title: "septena.app",
      notes: "",
      referenceUrl: "https://www.septena.app/changelog",
      referenceTitle: "septena.app",
      files: [],
    });
  });

  it("avoids duplicating title + URL into notes when a browser packs both into text", () => {
    const sameLine = normalizeSharePayload({
      title: "Project Plan",
      text: "Project Plan https://docs.example.com/plan",
    });
    assert.deepEqual(sameLine, {
      title: "Project Plan",
      notes: "",
      referenceUrl: "https://docs.example.com/plan",
      referenceTitle: "Project Plan",
      files: [],
    });

    const twoLines = normalizeSharePayload({
      title: "Project Plan",
      text: "Project Plan\nhttps://docs.example.com/plan",
      url: "https://docs.example.com/plan",
    });
    assert.deepEqual(twoLines, {
      title: "Project Plan",
      notes: "",
      referenceUrl: "https://docs.example.com/plan",
      referenceTitle: "Project Plan",
      files: [],
    });
  });

  it("keeps shared text as notes alongside an extracted URL reference", () => {
    const withStandaloneUrlLine = normalizeSharePayload({
      title: "Quarterly review",
      text: "Read section 3 before Friday\nhttps://example.com/q4",
    });
    assert.deepEqual(withStandaloneUrlLine, {
      title: "Quarterly review",
      notes: "Read section 3 before Friday",
      referenceUrl: "https://example.com/q4",
      referenceTitle: "Quarterly review",
      files: [],
    });

    const inlineProseNoTitle = normalizeSharePayload({
      text: "Check the invoice at https://billing.example.com/inv/42.",
    });
    assert.deepEqual(inlineProseNoTitle, {
      title: "billing.example.com",
      notes: "Check the invoice at https://billing.example.com/inv/42.",
      referenceUrl: "https://billing.example.com/inv/42",
      referenceTitle: "billing.example.com",
      files: [],
    });
  });

  it("uses first line as title and remaining lines as notes when sharing plain text without title or URL", () => {
    const multiLine = normalizeSharePayload({
      text: "Buy groceries\nOat milk\nSourdough bread",
    });
    assert.deepEqual(multiLine, {
      title: "Buy groceries",
      notes: "Oat milk\nSourdough bread",
      files: [],
    });

    const singleLine = normalizeSharePayload({
      text: "Call dentist tomorrow",
    });
    assert.deepEqual(singleLine, {
      title: "Call dentist tomorrow",
      notes: "",
      files: [],
    });

    const titleAndNotes = normalizeSharePayload({
      title: "Meeting notes",
      text: "Action items from design sync",
    });
    assert.deepEqual(titleAndNotes, {
      title: "Meeting notes",
      notes: "Action items from design sync",
      files: [],
    });
  });

  it("keeps shared files and derives a clean title fallback when only files are shared", () => {
    const photo = new File([new Uint8Array([1, 2, 3])], "IMG_2048.jpg", { type: "image/jpeg" });
    const pdf = new File([new Uint8Array([4, 5])], "receipt.pdf", { type: "application/pdf" });

    const filesOnly = normalizeSharePayload({ files: [photo, pdf] });
    assert.ok(filesOnly);
    assert.equal(filesOnly.title, "IMG_2048");
    assert.equal(filesOnly.notes, "");
    assert.equal(filesOnly.referenceUrl, undefined);
    assert.equal(filesOnly.files.length, 2);
    assert.equal(filesOnly.files[0].name, "IMG_2048.jpg");
    assert.equal(filesOnly.files[1].name, "receipt.pdf");
  });

  it("returns null for an empty share payload", () => {
    assert.equal(normalizeSharePayload({}), null);
    assert.equal(normalizeSharePayload({ title: "  ", text: "\n", url: "" }), null);
  });

  it("parses backwards-compatible GET share query params", () => {
    const result = parseShareSearchParams(
      "?share_title=Read+later&share_text=Key+takeaway&share_url=https%3A%2F%2Fexample.org%2Fpost",
    );
    assert.deepEqual(result, {
      title: "Read later",
      notes: "Key takeaway",
      referenceUrl: "https://example.org/post",
      referenceTitle: "Read later",
      files: [],
    });
    assert.equal(parseShareSearchParams("?tag=work"), null);
  });

  it("normalizes multipart/form-data FormData payloads with text, links, and multiple files", () => {
    const form = new FormData();
    form.set(SHARE_TITLE_FIELD, "Expense receipt");
    form.set(SHARE_TEXT_FIELD, "Hotel stay in Berlin");
    form.set(SHARE_URL_FIELD, "https://travel.example.com/booking/99");
    form.append(SHARE_FILE_FIELD, new File(["abc"], "receipt.pdf", { type: "application/pdf" }));
    form.append(SHARE_FILE_FIELD, new File(["xyz"], "photo.png", { type: "image/png" }));
    // Empty unnamed placeholder should be ignored.
    form.append(SHARE_FILE_FIELD, new File([], ""));

    const raw = parseShareFormData(form);
    assert.equal(raw.files?.length, 2);

    const normalized = normalizeShareFormData(form);
    assert.ok(normalized);
    assert.equal(normalized.title, "Expense receipt");
    assert.equal(normalized.notes, "Hotel stay in Berlin");
    assert.equal(normalized.referenceUrl, "https://travel.example.com/booking/99");
    assert.equal(normalized.referenceTitle, "Expense receipt");
    assert.deepEqual(
      normalized.files.map((f) => f.name),
      ["receipt.pdf", "photo.png"],
    );
  });

  it("reconstructs File objects from stored Service Worker IndexedDB records", async () => {
    const blob = new Blob(["hello world"], { type: "text/plain" });
    const files = reconstructSharedFiles([
      { name: "note.txt", type: "text/plain", lastModified: 1_700_000_000_000, blob },
    ]);
    assert.equal(files.length, 1);
    assert.equal(files[0].name, "note.txt");
    assert.equal(files[0].type, "text/plain");
    assert.equal(files[0].lastModified, 1_700_000_000_000);
    assert.equal(await files[0].text(), "hello world");
  });

  it("formats helper fallbacks for URL hosts and file names", () => {
    assert.equal(urlHostTitle("https://www.example.com/path"), "example.com");
    assert.equal(urlHostTitle("https://sub.domain.org"), "sub.domain.org");
    assert.equal(fileNameToTitle("report.final.pdf"), "report.final");
    assert.equal(fileNameToTitle(".env"), ".env");
    assert.equal(fileNameToTitle("README"), "README");
  });
});
