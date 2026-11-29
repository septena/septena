// App Store Connect API access for CI scripts: an ES256 token from the API
// key in the environment, and a JSON request helper.

import { createPrivateKey, sign } from "node:crypto";

export const env = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const b64url = (value) => Buffer.from(value).toString("base64url");

export function appStoreToken() {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "ES256", kid: env("APPLE_API_KEY_ID"), typ: "JWT" }));
  const claims = b64url(JSON.stringify({ iss: env("APPLE_API_ISSUER_ID"), iat: now, exp: now + 15 * 60, aud: "appstoreconnect-v1" }));
  const signature = sign("sha256", Buffer.from(`${header}.${claims}`), {
    key: createPrivateKey(env("APPLE_API_KEY")),
    dsaEncoding: "ieee-p1363",
  });
  return `${header}.${claims}.${b64url(signature)}`;
}

export async function ascJson(method, path, body) {
  const response = await fetch(`https://api.appstoreconnect.apple.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${appStoreToken()}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`App Store Connect ${method} ${path.split("?")[0]} failed (${response.status}): ${text.slice(0, 400)}`);
  return JSON.parse(text);
}
