import { describe, it } from "node:test";
import assert from "node:assert/strict";

// App links for invite URLs (#560): the apple-app-site-association file and
// assetlinks.json that let https://api.septena.app/join/<token> open the app.

const { appleAppSiteAssociation, appleAppSiteAssociationRoute, assetLinks, assetLinksRoute, parseFingerprints } = await import("../src/api/appLinks.ts");
const { Hono } = await import("hono");

const RELEASE = "3B:DB:7E:5B:E5:6B:70:A3:68:61:68:B4:5D:95:75:FE:94:76:5D:EA:A2:0F:9F:B9:16:02:3C:B7:FD:26:1D:8E";
const UPLOAD = "22:AE:B2:55:63:EE:34:4D:B0:65:1F:AF:A1:53:C1:96:0D:9E:78:A4:7E:4F:15:26:12:64:41:41:34:60:2A:96";

function app() {
  const hono = new Hono<{ Bindings: { APPLE_TEAM_ID?: string; ANDROID_CERT_SHA256?: string } }>();
  hono.get("/.well-known/apple-app-site-association", appleAppSiteAssociationRoute as never);
  hono.get("/.well-known/assetlinks.json", assetLinksRoute as never);
  return hono;
}

describe("apple-app-site-association", () => {
  it("lists the app and the join path", () => {
    assert.deepEqual(appleAppSiteAssociation("992N457T8D"), {
      applinks: { details: [{ appIDs: ["992N457T8D.com.septena.tasks"], components: [{ "/": "/join/*" }] }] },
    });
  });

  it("refuses a missing or malformed team id", () => {
    assert.equal(appleAppSiteAssociation(undefined), null);
    assert.equal(appleAppSiteAssociation("not a team"), null);
  });

  it("answers 200 JSON with no redirect", async () => {
    const res = await app().request("/.well-known/apple-app-site-association", {}, { APPLE_TEAM_ID: "992N457T8D" });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /^application\/json/);
    const body = await res.json() as { applinks: { details: { appIDs: string[] }[] } };
    assert.deepEqual(body.applinks.details[0].appIDs, ["992N457T8D.com.septena.tasks"]);
  });

  it("is 404 without a team id", async () => {
    const res = await app().request("/.well-known/apple-app-site-association", {}, {});
    assert.equal(res.status, 404);
  });
});

describe("assetlinks.json", () => {
  it("keeps well-formed fingerprints only", () => {
    assert.deepEqual(parseFingerprints(` ${RELEASE.toLowerCase()} ,nope, ${UPLOAD}`), [RELEASE, UPLOAD]);
    assert.deepEqual(parseFingerprints(undefined), []);
  });

  it("delegates every URL to the Android package", () => {
    assert.deepEqual(assetLinks(`${RELEASE},${UPLOAD}`), [{
      relation: ["delegate_permission/common.handle_all_urls"],
      target: { namespace: "android_app", package_name: "app.septena.android", sha256_cert_fingerprints: [RELEASE, UPLOAD] },
    }]);
    assert.equal(assetLinks(""), null);
  });

  it("answers 200 JSON", async () => {
    const res = await app().request("/.well-known/assetlinks.json", {}, { ANDROID_CERT_SHA256: RELEASE });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /^application\/json/);
    const body = await res.json() as { target: { sha256_cert_fingerprints: string[] } }[];
    assert.deepEqual(body[0].target.sha256_cert_fingerprints, [RELEASE]);
  });

  it("is 404 without a fingerprint", async () => {
    const res = await app().request("/.well-known/assetlinks.json", {}, {});
    assert.equal(res.status, 404);
  });
});
