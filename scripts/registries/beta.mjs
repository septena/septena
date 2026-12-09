import { assert, stringsOf } from "./lib/common.mjs";

// ---- beta.json (ADR 0064) ----
export function validateBeta(beta, caps) {
  assert(beta.version === 1, "beta.json: version must be 1");
  for (const [k, v] of Object.entries(beta.copy)) assert(typeof v === "string" && v.length > 0, `beta.json: copy.${k} missing`);
  for (const k of ["cardTitle", "cardBody", "cardOpen", "cardDismiss"]) assert(beta.copy[k], `beta.json: copy.${k} missing`);
  assert(beta.project && typeof beta.project.title === "string" && beta.project.title.trim(), "beta.json: project.title missing");
  assert(typeof beta.project.notes === "string" && beta.project.notes.trim(), "beta.json: project.notes missing");
  for (const k of ["title", "intro", "used", "loading", "failed", "retry", "tickFailed"]) assert(typeof beta.page?.[k] === "string" && beta.page[k].trim(), `beta.json: page.${k} missing (ADR 0079)`);
  const ids = new Set();
  for (const item of beta.items) {
    assert(/^[a-z][a-z-]*$/.test(item.id) && !ids.has(item.id), `beta.json: bad or duplicate id "${item.id}"`);
    ids.add(item.id);
    assert(item.title && item.try, `beta.json: ${item.id} needs title and try`);
    const links = [...item.title.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)];
    assert(links.length > 0, `beta.json: ${item.id} title needs at least one link to its septena.app page`);
    for (const [, label, href] of links) assert(label && /^\/[a-z0-9/-]+$/.test(href), `beta.json: ${item.id} link "${label}" needs a septena.app path`);
    assert(!/[[\]()]/.test(item.title.replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")), `beta.json: ${item.id} title has a stray bracket`);
    // An "ask" (send feedback, answer the day-14 questions) is not an app
    // part, so it may name no feature. Every other item names shipping ones.
    assert(item.kind === undefined || item.kind === "ask", `beta.json: ${item.id} kind must be "ask" or absent`);
    // `codeOnly`: seeded for code testers only, never in the open beta (ADR 0078).
    assert(item.codeOnly === undefined || item.codeOnly === true, `beta.json: ${item.id} codeOnly must be true or absent`);
    assert(Array.isArray(item.features) && (item.kind === "ask" || item.features.length > 0), `beta.json: ${item.id} needs features`);
    for (const f of item.features) assert(f in caps.capabilities, `beta.json: ${item.id} unknown feature "${f}"`);
    if (item.kind !== "ask") assert(item.features.some((f) => caps.platforms.some((p) => caps.capabilities[f][p] === "ships")), `beta.json: ${item.id} ships on no platform`);
  }
  for (const [p, v] of stringsOf(beta, "beta")) assert(!/[–—]/.test(v), `beta.json: ${p} contains an em or en dash`);
}

// The Swift side of beta.json (ADR 0079): the checklist on the Today card.
// English only, like the server copy: no RegistryL10n lookup.
export function swiftBeta(lines, bundle) {
  const beta = bundle.beta;
  const str = (s) => JSON.stringify(s);
  lines.push("// MARK: - Beta checklist (registry/beta.json, ADR 0079)");
  lines.push("");
  lines.push("/// One beta checklist item (`registry/beta.json` `items`). English: the beta is English.");
  lines.push("struct RegistryBetaItem: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  /// The title, with Markdown links to septena.app pages (`[Do](/workflows/do)`).");
  lines.push("  let title: String");
  lines.push("  /// The `try` line: what to do.");
  lines.push("  let tryLine: String");
  lines.push("}");
  lines.push("");
  lines.push("/// The beta checklist's words and items (`registry/beta.json`). English only.");
  lines.push("enum RegistryBeta {");
  for (const [block, values] of [["Copy", beta.copy], ["Page", beta.page]]) {
    lines.push(`  enum ${block} {`);
    for (const [k, v] of Object.entries(values)) lines.push(`    static let ${k}: String = ${str(v)}`);
    lines.push("  }");
  }
  lines.push("  /// Every item in registry order. The server says which ones an account gets.");
  lines.push("  static let items: [RegistryBetaItem] = [");
  for (const i of beta.items) lines.push(`    RegistryBetaItem(id: ${str(i.id)}, title: ${str(i.title)}, tryLine: ${str(i.try)}),`);
  lines.push("  ]");
  lines.push("  static let byId: [String: RegistryBetaItem] = Dictionary(uniqueKeysWithValues: items.map { ($0.id, $0) })");
  lines.push("}");
  lines.push("");
}
