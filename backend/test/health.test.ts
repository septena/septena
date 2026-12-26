import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { BUILD_COMMIT } from "../src/buildInfo.ts";
import { buildCommit, stampText } from "../scripts/stamp-build-info.mjs";

describe("buildInfo and stamp-build-info (#1843)", () => {
  it("exports a non-empty BUILD_COMMIT default", () => {
    assert.equal(typeof BUILD_COMMIT, "string");
    assert.ok(BUILD_COMMIT.length > 0);
  });

  it("prefers CI commit variables in priority order", () => {
    const sha = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";
    assert.equal(
      buildCommit({ GITHUB_SHA: sha }, () => { throw new Error("should not call git"); }),
      sha,
    );
    assert.equal(
      buildCommit({ WORKERS_CI_COMMIT_SHA: "1234567", GITHUB_SHA: sha }, () => ""),
      "1234567",
    );
  });

  it("falls back to git rev-parse HEAD when CI vars are absent", () => {
    assert.equal(buildCommit({}, () => "abcdef0123456\n"), "abcdef0123456");
  });

  it("returns unknown when no valid commit SHA is available", () => {
    assert.equal(buildCommit({ GITHUB_SHA: "not-a-sha" }, () => ""), "unknown");
    assert.equal(buildCommit({}, () => { throw new Error("no git"); }), "unknown");
  });

  it("formats a valid TypeScript buildInfo module", () => {
    const text = stampText("abcdef1234567");
    assert.match(text, /export const BUILD_COMMIT: string = "abcdef1234567";/);
  });
});
