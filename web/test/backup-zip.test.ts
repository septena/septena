import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseImportFile } from "../src/lib/export.ts";
import { isSafeZipPath, readZipEntries, readZipFile } from "../src/lib/zip.ts";

// Zipped the way Export zips it (NSFileCoordinator), with one folder around the bundle.
const FIXTURE = new Uint8Array(readFileSync(new URL("./fixtures/export-bundle.zip", import.meta.url)));
const FILE = "septena-tasks-2026-12-21/attachments/a1-note.txt";

/** The fixture with the central directory record of `name` changed. */
function patched(name: string, change: (view: DataView, record: number) => void): Uint8Array {
  const zip = new Uint8Array(FIXTURE);
  const view = new DataView(zip.buffer);
  for (let at = 0; at + 46 <= zip.length; at++) {
    if (view.getUint32(at, true) !== 0x02014b50) continue;
    const length = view.getUint16(at + 28, true);
    if (new TextDecoder().decode(zip.subarray(at + 46, at + 46 + length)) !== name) continue;
    change(view, at);
    return zip;
  }
  throw new Error(`no ${name} in the fixture`);
}

const restore = (zip: Uint8Array) => parseImportFile(new Blob([new Uint8Array(zip)]));

test("an Export .zip maps tables and attachment_files", async () => {
  const preview = await restore(FIXTURE);
  assert.equal(preview.areas.length, 1);
  assert.equal(preview.tasks[0].id, "t1");
  assert.equal(preview.checklistItems[0].taskId, "t1");
  const [file] = preview.attachments ?? [];
  assert.deepEqual(
    [file.id, file.taskId, file.filename, file.contentType, file.byteCount],
    ["a1", "t1", "note.txt", "text/plain", 400],
  );
  assert.equal(new TextDecoder().decode(await file.read()), "septena\n".repeat(50));
});

test("unsafe paths refuse the whole archive", async () => {
  for (const start of ["../", "/", "\\", "C:"]) {
    const zip = patched(FILE, (view, at) => {
      new Uint8Array(view.buffer).set(new TextEncoder().encode(start), at + 46);
    });
    assert.throws(() => readZipEntries(zip), /unsafe file path/, start);
    await assert.rejects(restore(zip), /unsafe file path/, start);
  }
  assert.equal(isSafeZipPath("attachments/a..b"), true);
});

test("a wrong CRC or size refuses the whole archive", async () => {
  for (const offset of [16, 24]) {
    const zip = patched(FILE, (view, at) => view.setUint32(at + offset, view.getUint32(at + offset, true) + 1, true));
    await assert.rejects(readZipFile(zip, readZipEntries(zip).get(FILE)!, 1 << 20), /damaged/);
    await assert.rejects(restore(zip), /damaged/);
  }
});
