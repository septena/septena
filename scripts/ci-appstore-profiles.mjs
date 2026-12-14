#!/usr/bin/env node
// Install an App Store provisioning profile for each bundle id of the
// archive, made with the Apple Distribution certificate CI holds, and write
// the bundle-id-to-profile map for a manual-signing export (septena#904).
//
// Automatic signing at export stopped working on 2026-11-27: Xcode asked for
// cloud signing, which the API key may not use. A profile made through the
// API with our own certificate needs no cloud signing.
//
// It reuses the profile "Septena CI App Store <bundle id>" while that profile
// is active and holds the certificate, and makes a new one otherwise.
//
// Env: APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER_ID,
//      DIST_CERT_SERIAL (hex, from openssl), BUNDLE_IDS (space separated),
//      PROFILES_PLIST (path to write the <dict> of bundle id -> profile name),
//      PROFILE_TYPE (IOS_APP_STORE, the default, or MAC_APP_STORE).

import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ascJson, env } from "./lib/app-store-connect.mjs";

const PROFILE_TYPE = process.env.PROFILE_TYPE ?? "IOS_APP_STORE";
if (!["IOS_APP_STORE", "MAC_APP_STORE"].includes(PROFILE_TYPE)) throw new Error(`Unknown PROFILE_TYPE ${PROFILE_TYPE}`);
const MAC = PROFILE_TYPE === "MAC_APP_STORE";
// The iOS and Mac profiles of one bundle id need different names.
const PREFIX = MAC ? "Septena CI Mac App Store" : "Septena CI App Store";

async function distributionCertificate(serial) {
  const certs = await ascJson("GET", "/v1/certificates?filter[certificateType]=DISTRIBUTION&limit=200");
  const want = serial.replace(/^0+/, "").toUpperCase();
  const match = certs.data.find((c) => (c.attributes.serialNumber ?? "").replace(/^0+/, "").toUpperCase() === want);
  if (!match) throw new Error(`No Apple Distribution certificate on the team has serial ${serial}`);
  return match.id;
}

async function bundleResource(identifier) {
  const found = await ascJson("GET", `/v1/bundleIds?filter[identifier]=${encodeURIComponent(identifier)}&limit=200`);
  const match = found.data.find((b) => b.attributes.identifier === identifier);
  if (!match) throw new Error(`No App ID ${identifier} on the team`);
  return match.id;
}

async function profileFor(identifier, certId) {
  const name = `${PREFIX} ${identifier}`;
  const found = await ascJson(
    "GET",
    `/v1/profiles?filter[name]=${encodeURIComponent(name)}&filter[profileType]=${PROFILE_TYPE}&include=certificates&limit=50`,
  );
  const usable = found.data.find((p) =>
    p.attributes.name === name &&
    p.attributes.profileState === "ACTIVE" &&
    (p.relationships?.certificates?.data ?? []).some((c) => c.id === certId));
  if (usable) return usable;
  // App Store Connect refuses a second profile with the same name (409), and a
  // profile goes INVALID when its App ID's capabilities change. Delete the
  // stale ones first so the run makes a fresh profile instead of failing.
  for (const stale of found.data.filter((p) => p.attributes.name === name)) {
    await ascJson("DELETE", `/v1/profiles/${stale.id}`);
    console.log(`Deleted ${stale.attributes.profileState} profile ${name} (${stale.id}).`);
  }
  const made = await ascJson("POST", "/v1/profiles", {
    data: {
      type: "profiles",
      attributes: { name, profileType: PROFILE_TYPE },
      relationships: {
        bundleId: { data: { type: "bundleIds", id: await bundleResource(identifier) } },
        certificates: { data: [{ type: "certificates", id: certId }] },
      },
    },
  });
  console.log(`Made profile ${name}.`);
  return made.data;
}

const certId = await distributionCertificate(env("DIST_CERT_SERIAL"));
// Xcode reads both folders; a Mac profile ends in .provisionprofile.
const dirs = [
  join(homedir(), "Library/MobileDevice/Provisioning Profiles"),
  join(homedir(), "Library/Developer/Xcode/UserData/Provisioning Profiles"),
];
for (const dir of dirs) mkdirSync(dir, { recursive: true });
const ext = MAC ? "provisionprofile" : "mobileprovision";
const entries = [];
for (const identifier of env("BUNDLE_IDS").split(/\s+/).filter(Boolean)) {
  const profile = await profileFor(identifier, certId);
  const { uuid, name, profileContent } = profile.attributes;
  for (const dir of dirs) writeFileSync(join(dir, `${uuid}.${ext}`), Buffer.from(profileContent, "base64"));
  entries.push(`    <key>${identifier}</key><string>${name}</string>`);
  console.log(`Installed ${name}.`);
}
writeFileSync(env("PROFILES_PLIST"), `<dict>\n${entries.join("\n")}\n  </dict>\n`);
