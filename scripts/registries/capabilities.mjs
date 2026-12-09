import { assert } from "./lib/common.mjs";
import { swiftStr } from "./lib/swift.mjs";
import { validateFeaturesSource } from "./emit/features.mjs";

export function validateCapabilities(caps, mcpTools) {
  assert(caps.version === 1, "capabilities.json: version must be 1");
  assert(Array.isArray(caps.platforms) && caps.platforms.length > 0, "capabilities.json: missing platforms");
  const validStatuses = new Set(caps.statuses);
  assert(validStatuses.size > 0, "capabilities.json: missing statuses");
  for (const [id, entry] of Object.entries(caps.capabilities)) {
    assert(typeof entry.title === "string" && entry.title.length > 0, `capabilities.json: ${id} missing title`);
    for (const p of caps.platforms) {
      assert(validStatuses.has(entry[p]), `capabilities.json: ${id}.${p} has invalid status "${entry[p]}"`);
    }
    // The agent door (ADR 0050, AS7 #628): the MCP tools that reach the
    // capability, or "none". Every name must be a tool the backend registers.
    const agent = entry.agent;
    assert(agent === "none" || (Array.isArray(agent) && agent.length > 0), `capabilities.json: ${id} needs "agent": a list of MCP tool names, or "none"`);
    if (Array.isArray(agent)) {
      assert(new Set(agent).size === agent.length, `capabilities.json: ${id}.agent names a tool twice`);
      for (const tool of agent) assert(mcpTools.has(tool), `capabilities.json: ${id}.agent names "${tool}", which the backend does not register (scripts/lib/mcp-tools.mjs)`);
    }
    // Help follows the feature (ADR 0065): a capability that ships or is
    // partial on any platform names the septena.app guides that explain it,
    // or the septena/site issue that will write them.
    const docs = entry.docs;
    const live = caps.platforms.some((p) => entry[p] === "ships" || entry[p] === "partial");
    if (docs === undefined) {
      assert(!live, `capabilities.json: ${id} ships, so it needs "docs": the septena.app guide slugs that explain it, or { "pending": "https://github.com/septena/site/issues/<n>" } (ADR 0065)`);
    } else if (Array.isArray(docs)) {
      assert(docs.length > 0, `capabilities.json: ${id}.docs is empty; name a guide slug or use { "pending": "<septena/site issue URL>" }`);
      assert(new Set(docs).size === docs.length, `capabilities.json: ${id}.docs names a slug twice`);
      for (const slug of docs) assert(typeof slug === "string" && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug), `capabilities.json: ${id}.docs has "${slug}", which is not a guide slug (lowercase words joined by hyphens)`);
    } else {
      assert(docs && typeof docs === "object" && Object.keys(docs).length === 1 && typeof docs.pending === "string" && /^https:\/\/github\.com\/septena\/site\/issues\/\d+$/.test(docs.pending),
        `capabilities.json: ${id}.docs must be a list of guide slugs or { "pending": "https://github.com/septena/site/issues/<n>" }`);
    }
    validateGaps(caps, id, entry);
    const known = new Set(["title", "agent", "docs", "refs", "gaps", "owner", "notes", ...caps.platforms]);
    for (const key of Object.keys(entry)) assert(known.has(key), `capabilities.json: ${id} has unknown field "${key}"`);
  }
  validateFeaturesSource(caps, assert);
}


/**
 * `gaps` names, per platform, the open issues behind each `partial` or
 * `planned` cell: `{ "windows": ["septena#1512"], "watchos": ["septena#1385"] }`.
 * Every gap cell has an entry, a `ships` or `not_applicable` cell has none, and
 * `refs` is exactly the issues the gaps name (features.json keeps `refs`).
 */
export function validateGaps(caps, id, entry) {
  const gaps = entry.gaps ?? {};
  assert(gaps && typeof gaps === "object" && !Array.isArray(gaps), `capabilities.json: ${id}.gaps is an object keyed by platform`);
  for (const [p, refs] of Object.entries(gaps)) {
    assert(caps.platforms.includes(p), `capabilities.json: ${id}.gaps names "${p}", which is not a platform`);
    assert(Array.isArray(refs) && refs.length > 0, `capabilities.json: ${id}.gaps.${p} is a non-empty list of issues (repo#12)`);
    for (const ref of refs) assert(/^[a-z0-9-]+#\d+$/.test(ref), `capabilities.json: ${id}.gaps.${p} has "${ref}"; use repo#12`);
    assert(new Set(refs).size === refs.length, `capabilities.json: ${id}.gaps.${p} names an issue twice`);
  }
  for (const p of caps.platforms) {
    const gap = entry[p] === "partial" || entry[p] === "planned";
    if (gap) assert(gaps[p], `capabilities.json: ${id}.${p} is ${entry[p]} and has no "gaps.${p}": name the open issue that builds it`);
    else assert(!gaps[p], `capabilities.json: ${id}.${p} is ${entry[p]}, so it has no "gaps.${p}"; remove it`);
  }
  const named = new Set(Object.values(gaps).flat());
  const refs = entry.refs ?? [];
  assert(refs.length === named.size && refs.every((r) => named.has(r)), `capabilities.json: ${id}.refs must list exactly the issues in "gaps" (${[...named].join(", ") || "none"})`);
}

export function swiftCapabilities(lines, bundle, ctx) {
  const { caps } = bundle;
  // 9. Capabilities parity ledger
  lines.push("/// Canonical capability parity ledger (`registry/capabilities.json`, ADR 0013 / ADR 0015).");
  lines.push("enum RegistryCapabilities {");
  lines.push("  static let byPlatform: [String: [String: String]] = [");
  for (const p of caps.platforms) {
    const pairs = Object.entries(caps.capabilities).map(([id, entry]) => `${swiftStr(id)}: ${swiftStr(entry[p])}`);
    lines.push(`    ${swiftStr(p)}: [${pairs.join(", ")}],`);
  }
  lines.push("  ]");
  lines.push("");
  lines.push("  /// `ships`, `partial`, `planned` or `not_applicable`; nil for an unknown platform or ID.");
  lines.push("  static func status(_ featureId: String, on platform: String) -> String? {");
  lines.push("    byPlatform[platform]?[featureId]");
  lines.push("  }");
  lines.push("");
  lines.push("  /// A surface for `featureId` renders on `platform` only when it ships there");
  lines.push("  /// (fully or partly). Planned and not-applicable features show no dead UI (ADR 0015).");
  lines.push("  static func isAvailable(_ featureId: String, on platform: String) -> Bool {");
  lines.push("    switch status(featureId, on: platform) {");
  lines.push('    case "ships", "partial": return true');
  lines.push("    default: return false");
  lines.push("    }");
  lines.push("  }");
  lines.push("}");
  lines.push("");
}
