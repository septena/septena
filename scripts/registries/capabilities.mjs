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
    const known = new Set(["title", "agent", "docs", "refs", "owner", "notes", ...caps.platforms]);
    for (const key of Object.keys(entry)) assert(known.has(key), `capabilities.json: ${id} has unknown field "${key}"`);
  }
  validateFeaturesSource(caps, assert);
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
