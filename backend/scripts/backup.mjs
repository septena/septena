#!/usr/bin/env node
// The backup's operator commands (#1197, docs/backups.md). Each one calls an
// admin route of the backend; the work runs in the Worker.
//
//   node scripts/backup.mjs run [--fresh]
//       One backup tick now, also before 03:00 UTC. Repeat until "done": true.
//       --fresh starts today's backup again and overwrites its files.
//   node scripts/backup.mjs restore-test [--day YYYY-MM-DD] [--limit N]
//       Restore the newest (or that day's) backup into throwaway objects and
//       compare with manifest.json. Writes no production data.
//   node scripts/backup.mjs restore <day> <store> <id> [--live]
//       Restore one object. Without --live it goes into a throwaway object
//       and is wiped after the check. With --live it OVERWRITES the object
//       named <id>. <store>: TaskStore | ProjectStore | AccountStore |
//       SupportStore (the two global stores take the id "global") |
//       IdentityStore (ids shard-00 to shard-63).
//   node scripts/backup.mjs decrypt <in-file> <out-file>
//       Decrypt one sbk1 file on this Mac (a KV dump, an attachment copy, a
//       file from the off-site bucket). Uses src/backups/crypto.ts.
//
// ADMIN_TOKEN is read from the macOS keychain (service septena-cf/ADMIN_TOKEN)
// and never printed. restore-test and restore also send the backup secret key
// (service septena-backup-key, account mz; docs/backups.md "Encryption") so
// the Worker can decrypt the files. It is never printed or stored. SEPTENA_API overrides https://api.septena.app.

import { execFileSync } from "node:child_process";

const API = process.env.SEPTENA_API ?? "https://api.septena.app";
const [cmd, ...rest] = process.argv.slice(2);

function flag(name) {
  const i = rest.indexOf(name);
  return i >= 0 ? rest[i + 1] : undefined;
}

const adminToken = () =>
  execFileSync("security", ["find-generic-password", "-s", "septena-cf/ADMIN_TOKEN", "-w"], { encoding: "utf8" }).trim();

const backupKey = () =>
  execFileSync("security", ["find-generic-password", "-s", "septena-backup-key", "-a", "mz", "-w"], { encoding: "utf8" }).trim();

async function post(path, body = {}) {
  const res = await fetch(`${API}/v1${path}`, {
    method: "POST",
    headers: { "X-Admin-Token": adminToken(), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`POST ${path} -> ${res.status} ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

let out;
if (cmd === "decrypt") {
  const [inFile, outFile] = rest;
  if (!inFile || !outFile) throw new Error("usage: decrypt <in-file> <out-file>");
  const { readFileSync, writeFileSync } = await import("node:fs");
  const { decryptBackup } = await import("../src/backups/crypto.ts");
  const plain = await decryptBackup(backupKey(), new Uint8Array(readFileSync(inFile)));
  writeFileSync(outFile, plain, { mode: 0o600 });
  out = { decrypted: inFile, to: outFile, bytes: plain.length };
} else if (cmd === "run") {
  out = await post("/admin/backups/run", rest.includes("--fresh") ? { fresh: true } : {});
} else if (cmd === "restore-test") {
  const day = flag("--day");
  const limit = flag("--limit");
  out = await post("/admin/backups/restore-test", { ...(day ? { day } : {}), ...(limit ? { limit: Number(limit) } : {}), secret_key: backupKey() });
  if (!out.ok) process.exitCode = 1;
} else if (cmd === "restore") {
  const [day, store, id] = rest.filter((a) => !a.startsWith("--"));
  if (!day || !store || !id) throw new Error("usage: restore <day> <store> <id> [--live]");
  const live = rest.includes("--live");
  out = await post("/admin/backups/restore", { day, store, id, target: live ? "live" : "throwaway", ...(live ? { confirm: id } : {}), secret_key: backupKey() });
  if (!out.ok) process.exitCode = 1;
} else {
  console.error("usage: node scripts/backup.mjs run [--fresh] | restore-test [--day D] [--limit N] | restore <day> <store> <id> [--live] | decrypt <in> <out>");
  process.exit(2);
}
console.log(JSON.stringify(out, null, 2));
