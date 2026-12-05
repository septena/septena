// Service JWTs signed with a PEM private key: ES256 for Apple (App Store
// Connect, APNs, Sign in with Apple client secret) and RS256 for a Google
// service account assertion. See docs/shared-code.md §5.
//
// The caller owns the claims (iss, iat, exp, aud ...) and any cache. This file
// only encodes the header, imports the PKCS#8 key and signs. The key stays in
// a secret: the function takes the PEM text.
//
// Runtime: Web Crypto only. It runs on Workers and on Node 20+. No imports.
// Vendored into app repos by tools/sync.mjs. Do not edit a vendored copy.

export interface ServiceJwtOptions {
  /** PKCS#8 PEM text. Real newlines and literal `\n` escapes both work. */
  pem: string;
  claims: Readonly<Record<string, unknown>>;
  /** The `typ` header. Left out of the header when not set. */
  typ?: string;
}

export interface Es256JwtOptions extends ServiceJwtOptions {
  /** The `kid` header: the key id Apple shows for the key. */
  keyId: string;
}

const encoder = new TextEncoder();

/** Base64url without padding, as RFC 7515 requires. */
function base64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const jsonPart = (value: unknown): string => base64url(encoder.encode(JSON.stringify(value)));

/** Decodes a PKCS#8 PEM (`.p8`, a service account `private_key`) to DER bytes. Throws on an empty key. */
export function pkcs8FromPem(pem: string): Uint8Array<ArrayBuffer> {
  const stripped = pem
    .replace(/\\n/g, '\n')
    .replace(/-----(?:BEGIN|END)[^-]*-----/g, '')
    .replace(/\s+/g, '');
  if (!stripped) throw new Error('private key PEM is empty');
  const bin = atob(stripped);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** ES256 (ECDSA P-256, SHA-256). Web Crypto signs as raw r||s, the JWS format. */
export async function es256Jwt(options: Es256JwtOptions): Promise<string> {
  const key = await crypto.subtle.importKey('pkcs8', pkcs8FromPem(options.pem), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const header = { alg: 'ES256', kid: options.keyId, ...(options.typ ? { typ: options.typ } : {}) };
  const input = `${jsonPart(header)}.${jsonPart(options.claims)}`;
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, encoder.encode(input));
  return `${input}.${base64url(new Uint8Array(sig))}`;
}

/** RS256 (RSASSA-PKCS1-v1_5, SHA-256). The `typ` header is `JWT` unless set. */
export async function rs256Jwt(options: ServiceJwtOptions): Promise<string> {
  const key = await crypto.subtle.importKey('pkcs8', pkcs8FromPem(options.pem), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const input = `${jsonPart({ alg: 'RS256', typ: options.typ ?? 'JWT' })}.${jsonPart(options.claims)}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(input));
  return `${input}.${base64url(new Uint8Array(sig))}`;
}
