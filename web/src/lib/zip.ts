// A zip writer with stored (uncompressed) entries, used by the open-format export to bundle one .ics file
// per project, and a reader for restoring an Export .zip (docs/DATA_EXPORT_SPEC.md §3.2). Zero dependencies
// (AGENTS.md: prefer platform primitives).

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

let crcTable: Uint32Array | null = null;

export function crc32(data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = crcTable[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosTime(date: Date): { time: number; day: number } {
  const year = Math.max(date.getFullYear(), 1980);
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    day: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

/** Builds a zip archive. Names are UTF-8. */
export function buildZip(entries: readonly ZipEntry[], now: Date = new Date()): Uint8Array {
  const encoder = new TextEncoder();
  const { time, day } = dosTime(now);
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  const header = (size: number): { bytes: Uint8Array; view: DataView } => {
    const bytes = new Uint8Array(size);
    return { bytes, view: new DataView(bytes.buffer) };
  };

  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const crc = crc32(entry.data);
    const size = entry.data.length;

    const local = header(30 + name.length);
    local.view.setUint32(0, 0x04034b50, true);
    local.view.setUint16(4, 20, true);
    local.view.setUint16(6, 0x0800, true); // UTF-8 names
    local.view.setUint16(8, 0, true); // stored
    local.view.setUint16(10, time, true);
    local.view.setUint16(12, day, true);
    local.view.setUint32(14, crc, true);
    local.view.setUint32(18, size, true);
    local.view.setUint32(22, size, true);
    local.view.setUint16(26, name.length, true);
    local.view.setUint16(28, 0, true);
    local.bytes.set(name, 30);
    chunks.push(local.bytes, entry.data);

    const dir = header(46 + name.length);
    dir.view.setUint32(0, 0x02014b50, true);
    dir.view.setUint16(4, 20, true);
    dir.view.setUint16(6, 20, true);
    dir.view.setUint16(8, 0x0800, true);
    dir.view.setUint16(10, 0, true);
    dir.view.setUint16(12, time, true);
    dir.view.setUint16(14, day, true);
    dir.view.setUint32(16, crc, true);
    dir.view.setUint32(20, size, true);
    dir.view.setUint32(24, size, true);
    dir.view.setUint16(28, name.length, true);
    dir.view.setUint32(42, offset, true);
    dir.bytes.set(name, 46);
    central.push(dir.bytes);

    offset += local.bytes.length + size;
  }

  const centralSize = central.reduce((sum, c) => sum + c.length, 0);
  const end = header(22);
  end.view.setUint32(0, 0x06054b50, true);
  end.view.setUint16(8, entries.length, true);
  end.view.setUint16(10, entries.length, true);
  end.view.setUint32(12, centralSize, true);
  end.view.setUint32(16, offset, true);

  const parts = [...chunks, ...central, end.bytes];
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export interface ZipFileEntry {
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

const MAX_ENTRIES = 20_000;
const MAX_TOTAL_BYTES = 2 * 1024 ** 3;
/** ZIP64 writes this where the real number sits in an extra record. */
const ZIP64_MARK = 0xffffffff;

export type BackupZipErrorId = "zipDamaged" | "zipUnsafePath" | "zipTooLarge" | "zipBadRow" | "noTasksFile";

/** A refused backup .zip. `copyId` is its registry string in settings copy `backup_import`. */
export class BackupZipError extends Error {
  readonly copyId: BackupZipErrorId;
  constructor(copyId: BackupZipErrorId) {
    super(copyId);
    this.name = "BackupZipError";
    this.copyId = copyId;
  }
}

export function isSafeZipPath(path: string): boolean {
  return (
    path.length > 0 && !path.startsWith("/") && !/^.:/.test(path) && !path.includes("\\") &&
    !path.includes("\0") && !path.split("/").includes("..")
  );
}

/** The files of an archive, keyed by NFC name. Throws on any unsafe path; directories are left out. */
export function readZipEntries(zip: Uint8Array): Map<string, ZipFileEntry> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = zip.length - 22;
  const floor = Math.max(0, end - 65_535);
  while (end >= floor && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < floor) throw new BackupZipError("zipDamaged");
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  // ZIP64, which an Export of this size never writes, is refused (as on Apple).
  if (count === 0xffff || at === ZIP64_MARK || count > MAX_ENTRIES) throw new BackupZipError("zipTooLarge");

  const entries = new Map<string, ZipFileEntry>();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > zip.length || view.getUint32(at, true) !== 0x02014b50) throw new BackupZipError("zipDamaged");
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const nameLength = view.getUint16(at + 28, true);
    let name: string;
    try {
      name = decoder.decode(zip.subarray(at + 46, at + 46 + nameLength)).normalize("NFC");
    } catch {
      throw new BackupZipError("zipDamaged");
    }
    if (!isSafeZipPath(name)) throw new BackupZipError("zipUnsafePath");
    const entry = {
      method,
      crc: view.getUint32(at + 16, true),
      compressedSize: view.getUint32(at + 20, true),
      size: view.getUint32(at + 24, true),
      localOffset: view.getUint32(at + 42, true),
    };
    if ([entry.compressedSize, entry.size, entry.localOffset].includes(ZIP64_MARK)) {
      throw new BackupZipError("zipTooLarge");
    }
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    if (name.endsWith("/")) continue;
    if (flags & 1 || (method !== 0 && method !== 8) || entries.has(name)) throw new BackupZipError("zipDamaged");
    total += entry.size;
    if (total > MAX_TOTAL_BYTES) throw new BackupZipError("zipTooLarge");
    entries.set(name, entry);
  }
  return entries;
}

/** The bytes of one entry, checked against its declared size and CRC. */
export async function readZipFile(zip: Uint8Array, entry: ZipFileEntry, limit: number): Promise<Uint8Array> {
  if (entry.size > limit) throw new BackupZipError("zipTooLarge");
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const header = entry.localOffset;
  if (header + 30 > zip.length || view.getUint32(header, true) !== 0x04034b50) throw new BackupZipError("zipDamaged");
  const start = header + 30 + view.getUint16(header + 26, true) + view.getUint16(header + 28, true);
  if (start + entry.compressedSize > zip.length) throw new BackupZipError("zipDamaged");
  const packed = zip.slice(start, start + entry.compressedSize);

  let out: Uint8Array = packed;
  if (entry.method === 8) {
    out = new Uint8Array(entry.size);
    let written = 0;
    const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    for (;;) {
      const { done, value } = await reader.read().catch(() => {
        throw new BackupZipError("zipDamaged");
      });
      if (done) break;
      // Stop as soon as an entry inflates past its declared size.
      if (written + value.length > entry.size) {
        await reader.cancel();
        throw new BackupZipError("zipDamaged");
      }
      out.set(value, written);
      written += value.length;
    }
    if (written !== entry.size) throw new BackupZipError("zipDamaged");
  }
  if (out.length !== entry.size || crc32(out) !== entry.crc) throw new BackupZipError("zipDamaged");
  return out;
}
