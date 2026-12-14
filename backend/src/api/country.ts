/// The country Cloudflare saw for this request (ISO 3166-1 alpha-2), or null.
/// Cloudflare sends "XX" when it cannot tell and "T1" for Tor; both stay null.
export function requestCountry(req: Request): string | null {
  const code = (req as Request & { cf?: { country?: unknown } }).cf?.country;
  return typeof code === "string" && /^[A-Z]{2}$/.test(code) && code !== "XX" && code !== "T1" ? code : null;
}
