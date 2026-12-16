#!/usr/bin/env node
// testflight-live.mjs: the build that the public TestFlight link installs now.
// That is the newest build in the external group "Public beta" that passed
// beta review. A build that waits for review is not live yet, so this reads
// App Store Connect instead of trusting the upload.
//
// Prints one line for scripts/report-release.sh:
//     --version 0.9.6 --build 4189 --date 2026-12-15
// and prints nothing when no build is live. The date is the upload day (UTC).
//
// Env: APPLE_API_KEY (.p8 contents), APPLE_API_KEY_ID, APPLE_API_ISSUER_ID,
//      ASC_APP_ID, ASC_PLATFORM (IOS or MAC_OS, default IOS),
//      TESTFLIGHT_GROUP (default "Public beta").
// Runs in .github/workflows/release-status.yml.

import { ascJson, env } from "./lib/app-store-connect.mjs";

const APP_ID = env("ASC_APP_ID");
const PLATFORM = process.env.ASC_PLATFORM || "IOS";
const GROUP_NAME = process.env.TESTFLIGHT_GROUP || "Public beta";

const groups = await ascJson("GET", `/v1/betaGroups?filter[app]=${APP_ID}&filter[name]=${encodeURIComponent(GROUP_NAME)}&limit=200`);
// The name filter is not an exact match, so compare the name here.
const group = groups.data?.find((g) => g.attributes?.name === GROUP_NAME);
if (!group) throw new Error(`TestFlight group "${GROUP_NAME}" not found`);

const builds = await ascJson("GET",
  `/v1/builds?filter[app]=${APP_ID}&filter[betaGroups]=${group.id}` +
  `&filter[preReleaseVersion.platform]=${PLATFORM}&filter[expired]=false` +
  `&filter[betaAppReviewSubmission.betaReviewState]=APPROVED` +
  `&sort=-uploadedDate&limit=1&include=preReleaseVersion`);
const build = builds.data?.[0];
if (build) {
  const pre = builds.included?.find((i) => i.type === "preReleaseVersions" && i.id === build.relationships?.preReleaseVersion?.data?.id);
  const version = pre?.attributes?.version;
  const number = build.attributes?.version;
  const date = new Date(build.attributes?.uploadedDate).toISOString().slice(0, 10);
  if (!/^\d+\.\d\.\d$/.test(version ?? "") || !/^\d+$/.test(number ?? "")) {
    throw new Error(`unexpected build ${version} (${number})`);
  }
  console.log(`--version ${version} --build ${number} --date ${date}`);
}
