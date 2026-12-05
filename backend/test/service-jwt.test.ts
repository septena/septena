import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateKeyPairSync, createVerify, verify } from "node:crypto";

const { es256Jwt, rs256Jwt } = await import("../src/vendor/factory/service-jwt.ts");

const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
const claims = { iss: "team", iat: 1700000000, exp: 1700000600 };

describe("vendored service-jwt", () => {
  it("signs an ES256 token that verifies, and keeps typ out unless asked", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
    const token = await es256Jwt({ pem, keyId: "KID1", claims });
    const [h, p, s] = token.split(".");
    assert.deepEqual(decode(h!), { alg: "ES256", kid: "KID1" });
    assert.deepEqual(decode(p!), claims);
    assert.ok(verify("sha256", Buffer.from(`${h}.${p}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(s!, "base64url")));
    const typed = await es256Jwt({ pem, keyId: "KID1", claims, typ: "JWT" });
    assert.deepEqual(decode(typed.split(".")[0]!), { alg: "ES256", kid: "KID1", typ: "JWT" });
  });

  it("signs an RS256 token that verifies", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
    const token = await rs256Jwt({ pem, claims });
    const [h, p, s] = token.split(".");
    assert.deepEqual(decode(h!), { alg: "RS256", typ: "JWT" });
    assert.deepEqual(decode(p!), claims);
    assert.ok(createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, Buffer.from(s!, "base64url")));
  });
});
