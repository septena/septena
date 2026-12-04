#!/usr/bin/env node
// Copies the identity rows, email codes and agent-signup limits that the
// global AccountStore holds into the 64 IdentityStore shards (ADR 0074 §5,
// #1170, backend/README.md "Identity shards"). The work runs in the
// Worker: this script calls POST /v1/admin/identity-shards/backfill one page
// at a time until both cursors are null.
//
//   node scripts/identity-backfill.mjs [--limit N] [--after-key K] [--after-email E]
//
// A shard row that exists wins, so a second run copies nothing new and is
// safe. --after-key / --after-email resume from the cursor a stopped run
// printed. Run it after the deploy that adds IdentityStore, never before.
//
// ADMIN_TOKEN is read from the macOS keychain (service septena-cf/ADMIN_TOKEN)
// and never printed. SEPTENA_API overrides https://api.septena.app.

import { execFileSync } from "node:child_process";

const API = process.env.SEPTENA_API ?? "https://api.septena.app";
const args = process.argv.slice(2);

function flag(name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

const adminToken = execFileSync("security", ["find-generic-password", "-s", "septena-cf/ADMIN_TOKEN", "-w"], { encoding: "utf8" }).trim();

async function page(body) {
  const res = await fetch(`${API}/v1/admin/identity-shards/backfill`, {
    method: "POST",
    headers: { "X-Admin-Token": adminToken, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`backfill -> ${res.status} ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

const limit = flag("--limit") ? Number(flag("--limit")) : 200;
let afterKey = flag("--after-key");
let afterEmail = flag("--after-email");
const total = { pages: 0, identities: 0, imported: 0, conflicts: 0, emails: 0 };

for (;;) {
  const body = { limit, ...(afterKey !== undefined ? { after_key: afterKey } : {}), ...(afterEmail !== undefined ? { after_email: afterEmail } : {}) };
  let out;
  try {
    out = await page(body);
  } catch (error) {
    console.error(String(error));
    console.error(`Resume with: ${afterEmail !== undefined ? `--after-email '${afterEmail}'` : afterKey !== undefined ? `--after-key '${afterKey}'` : "(no flag, start again)"}`);
    process.exit(1);
  }
  total.pages += 1;
  total.identities += out.identities;
  total.imported += out.imported;
  total.conflicts += out.conflicts;
  total.emails += out.emails;
  console.error(`page ${total.pages}: ${out.identities} identities (${out.imported} new, ${out.conflicts} conflicts), ${out.emails} addresses`);
  if (out.nextKey !== null) {
    afterKey = out.nextKey;
  } else if (out.nextEmail !== null) {
    afterEmail = out.nextEmail;
  } else {
    break;
  }
}

console.log(JSON.stringify(total, null, 2));
if (total.conflicts > 0) process.exitCode = 1;
