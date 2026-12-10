import { assert, stringsOf } from "./lib/common.mjs";
import { BY_KEY, L, LOpt, swiftCaseDecl, swiftCaseName, swiftCaseRef, swiftOptStr, swiftStr } from "./lib/swift.mjs";
import * as L10N from "./l10n.mjs";

// The Weekly Reflection copy (surfaces.json `weeklyReflection`, #56): one
// line per stats note, with exactly the note's params as placeholders.
// ---- widgets.json (docs/WIDGETS_V2_SPEC.md §9, ADR 0073) ----
export const WIDGET_OPTION_TYPES = new Set(["list", "tag", "enum", "bool"]);
export const WIDGET_CONTROL_ACTIONS = new Set(["quickAdd", "openToday", "openDo"]);
export const WIDGET_ROW_SIZES = ["small", "medium", "large", "extraLarge"];
export function validateWidgets(w, { icons, caps, dests, tokens, surfaces }) {
  assert(w.version === 1, "widgets.json: version must be 1");
  assert(Number.isInteger(w.maxItemsPerList) && w.maxItemsPerList > 0, "widgets.json: maxItemsPerList must be a positive integer");
  for (const k of ["coalesceSeconds", "fallbackRefreshMinutes", "staleAfterMinutes"]) assert(Number.isInteger(w.push?.[k]) && w.push[k] > 0, `widgets.json: push.${k} must be a positive integer`);
  const feature = (id, where) => assert(id in caps.capabilities, `widgets.json: ${where} unknown featureId "${id}"`);
  const unique = (list, what) => { const ids = list.map((x) => x.id); assert(new Set(ids).size === ids.length, `widgets.json: duplicate ${what} id`); return new Set(ids); };
  const optionIds = unique(w.options, "option");
  const kindIds = unique(w.kinds, "kind");
  unique(w.controls, "control");
  unique(w.relevance, "relevance");
  for (const o of w.options) {
    assert(WIDGET_OPTION_TYPES.has(o.type), `widgets.json: option ${o.id} unknown type "${o.type}"`);
    assert(typeof o.title === "string" && o.title.length > 0, `widgets.json: option ${o.id} needs a title`);
    assert("default" in o, `widgets.json: option ${o.id} needs a default (null for none)`);
    if (o.type === "enum") {
      assert(Array.isArray(o.values) && o.values.length > 0, `widgets.json: option ${o.id} needs values`);
      const vals = new Set(o.values.map((v) => v.id));
      assert(vals.size === o.values.length && o.values.every((v) => v.title), `widgets.json: option ${o.id} values need unique ids and titles`);
      assert(vals.has(o.default), `widgets.json: option ${o.id} default "${o.default}" is not a value`);
    } else {
      assert(o.values === undefined, `widgets.json: option ${o.id} is not an enum and has values`);
      if (o.type === "bool") assert(typeof o.default === "boolean", `widgets.json: option ${o.id} default must be a boolean`);
    }
  }
  for (const k of w.kinds) {
    feature(k.featureId, `kind ${k.id}`);
    for (const f of ["appleKind", "title", "description"]) assert(typeof k[f] === "string" && k[f].length > 0, `widgets.json: kind ${k.id} needs ${f}`);
    for (const o of k.options) assert(optionIds.has(o), `widgets.json: kind ${k.id} names unknown option "${o}"`);
  }
  assert(new Set(w.kinds.map((k) => k.appleKind)).size === w.kinds.length, "widgets.json: two kinds share one appleKind");
  // Lists: every destination exists (Inbox is a band on Today, never a choice).
  const destIds = new Set(dests.destinations.map((d) => d.id));
  assert(w.lists.destinations.length > 0, "widgets.json: lists.destinations is empty");
  for (const d of w.lists.destinations) {
    assert(destIds.has(d), `widgets.json: lists.destinations names "${d}", which destinations.json does not have`);
    assert(d !== "inbox", "widgets.json: Inbox is a band on Today and never a widget list choice");
  }
  assert(w.lists.destinations.includes(w.lists.default), `widgets.json: lists.default "${w.lists.default}" is not in lists.destinations`);
  for (const p of w.lists.places) assert(["project", "area"].includes(p), `widgets.json: lists.places "${p}" must be project or area`);
  // Density: row items are taskRow ids or `place`; spacing is a token.
  const taskRowIds = new Set([...surfaces.taskRow.box.marks, ...surfaces.taskRow.titleEnd, ...surfaces.taskRow.trailing].map((i) => i.id));
  const densityIds = Object.keys(w.density);
  assert(densityIds.length > 0, "widgets.json: density is empty");
  const densityOpt = w.options.find((o) => o.type === "enum" && o.id === "density");
  if (densityOpt) assert(JSON.stringify(densityOpt.values.map((v) => v.id)) === JSON.stringify(densityIds), "widgets.json: the density option values must match the density keys, in order");
  for (const [id, d] of Object.entries(w.density)) {
    assert(typeof tokens.spacing?.[d.rowSpacing] === "number", `widgets.json: density.${id}.rowSpacing "${d.rowSpacing}" is not a tokens.json spacing key`);
    assert(JSON.stringify(Object.keys(d.rows)) === JSON.stringify(WIDGET_ROW_SIZES), `widgets.json: density.${id}.rows must be ${WIDGET_ROW_SIZES.join(", ")}`);
    for (const n of Object.values(d.rows)) assert(Number.isInteger(n) && n > 0 && n <= w.maxItemsPerList, `widgets.json: density.${id}.rows must be integers up to maxItemsPerList`);
    for (const item of d.rowItems) assert(item === "place" || taskRowIds.has(item), `widgets.json: density.${id}.rowItems "${item}" is not a taskRow item or "place"`);
  }
  for (const c of w.controls) {
    feature(c.featureId, `control ${c.id}`);
    assert(c.icon in icons.icons, `widgets.json: control ${c.id} unknown icon "${c.icon}"`);
    assert(WIDGET_CONTROL_ACTIONS.has(c.action), `widgets.json: control ${c.id} unknown action "${c.action}"`);
    assert(typeof c.title === "string" && c.title.length > 0, `widgets.json: control ${c.id} needs a title`);
  }
  for (const r of w.relevance) {
    assert(r.kinds.length > 0 && r.kinds.every((k) => kindIds.has(k)), `widgets.json: relevance ${r.id} names an unknown kind`);
    assert(typeof r.score === "number" && r.score > 0 && r.score <= 1, `widgets.json: relevance ${r.id} score must be in (0, 1]`);
    if (r.list !== undefined) assert(w.lists.destinations.includes(r.list), `widgets.json: relevance ${r.id} list "${r.list}" is not a list choice`);
    for (const t of [r.from, r.to].filter((x) => x !== undefined)) assert(/^([01]\d|2[0-3]):[0-5]\d$/.test(t), `widgets.json: relevance ${r.id} time "${t}" must be HH:mm`);
    assert((r.from === undefined) === (r.to === undefined), `widgets.json: relevance ${r.id} needs both from and to, or neither`);
    if (r.leadMinutes !== undefined) assert(Number.isInteger(r.leadMinutes) && r.leadMinutes > 0, `widgets.json: relevance ${r.id} leadMinutes must be a positive integer`);
  }
  const plural = (v) => v && typeof v === "object" && typeof v.one === "string" && typeof v.other === "string";
  for (const k of ["allDone", "nothingInDo", "unlockToSee", "signedOut", "symbolTitle", "symbolDetail"]) assert(typeof w.copy?.[k] === "string" && w.copy[k].length > 0, `widgets.json: copy.${k} missing`);
  for (const k of ["more", "redactedToday"]) assert(plural(w.copy?.[k]), `widgets.json: copy.${k} must be a plural object with one and other`);
  for (const [p, v] of stringsOf(w, "widgets")) assert(!/[–—]/.test(v), `widgets.json: ${p} contains an em or en dash`);
}


export function swiftWidgets(lines, bundle, ctx) {
  const { icons } = bundle;
  // 2c. Widgets (widgets.json, docs/WIDGETS_V2_SPEC.md, ADR 0073)
  {
    const W = bundle.widgets;
    const cases = (ids) => ids.map((id) => `case ${swiftCaseDecl(id)}`).join("; ");
    const idArr = (ids, ty) => `[${ids.map((id) => swiftCaseRef(id)).join(", ")}]${ty ? "" : ""}`;
    const kindIds = W.kinds.map((k) => k.id);
    const optionIds = W.options.map((o) => o.id);
    const densityIds = Object.keys(W.density);
    const controlIds = W.controls.map((c) => c.id);
    const relevanceIds = W.relevance.map((r) => r.id);
    const kindsOf = (ids) => `[${ids.map((id) => `.${swiftCaseName(id)}`).join(", ")}]`;
    lines.push("/// A widget kind (`registry/widgets.json` `kinds`).");
    lines.push(`enum RegistryWidgetKindID: String, CaseIterable, Sendable { ${cases(kindIds)} }`);
    lines.push("/// A widget option (`registry/widgets.json` `options`).");
    lines.push(`enum RegistryWidgetOptionID: String, CaseIterable, Sendable { ${cases(optionIds)} }`);
    lines.push("/// A widget row density (`registry/widgets.json` `density`).");
    lines.push(`enum RegistryWidgetDensityID: String, CaseIterable, Sendable { ${cases(densityIds)} }`);
    lines.push("/// A widget control (`registry/widgets.json` `controls`).");
    lines.push(`enum RegistryWidgetControlID: String, CaseIterable, Sendable { ${cases(controlIds)} }`);
    lines.push("/// A widget relevance rule (`registry/widgets.json` `relevance`).");
    lines.push(`enum RegistryWidgetRelevanceID: String, CaseIterable, Sendable { ${cases(relevanceIds)} }`);
    lines.push("");
    lines.push("struct RegistryWidgetKind: Sendable, Hashable, Identifiable {");
    for (const f of ["let id: RegistryWidgetKindID", "let featureId: String", "let appleKind: String", "let title: String", "let detail: String", "let options: [RegistryWidgetOptionID]"]) lines.push(`  ${f}`);
    lines.push("}");
    lines.push("struct RegistryWidgetOptionValue: Sendable, Hashable, Identifiable {");
    lines.push("  let id: String");
    lines.push("  let title: String");
    lines.push("}");
    lines.push("struct RegistryWidgetOption: Sendable, Hashable, Identifiable {");
    for (const f of ["let id: RegistryWidgetOptionID", "let type: String", "let title: String", "let detail: String?", "let defaultValue: String?", "let values: [RegistryWidgetOptionValue]"]) lines.push(`  ${f}`);
    lines.push("}");
    lines.push("struct RegistryWidgetDensity: Sendable, Hashable, Identifiable {");
    for (const f of ["let id: RegistryWidgetDensityID", "let rowSpacing: String", "let rows: [String: Int]", "let rowItems: [String]"]) lines.push(`  ${f}`);
    lines.push("}");
    lines.push("struct RegistryWidgetControl: Sendable, Hashable, Identifiable {");
    for (const f of ["let id: RegistryWidgetControlID", "let featureId: String", "let title: String", "let iconId: String", "let sfSymbol: String", "let action: String"]) lines.push(`  ${f}`);
    lines.push("}");
    lines.push("struct RegistryWidgetRelevance: Sendable, Hashable, Identifiable {");
    for (const f of ["let id: RegistryWidgetRelevanceID", "let kinds: [RegistryWidgetKindID]", "let when: String?", "let list: String?", "let from: String?", "let to: String?", "let leadMinutes: Int?", "let score: Double"]) lines.push(`  ${f}`);
    lines.push("}");
    lines.push("");
    lines.push("/// Widgets, controls and their options (`registry/widgets.json`, docs/WIDGETS_V2_SPEC.md, ADR 0073). The Rust core does not read this file.");
    lines.push("enum RegistryWidgets {");
    lines.push(`  static let maxItemsPerList: Int = ${W.maxItemsPerList}`);
    lines.push(`  static let pushFallbackRefreshMinutes: Int = ${W.push.fallbackRefreshMinutes}`);
    lines.push(`  static let pushStaleAfterMinutes: Int = ${W.push.staleAfterMinutes}`);
    lines.push(`  static let listDestinations: [String] = [${W.lists.destinations.map(swiftStr).join(", ")}]`);
    lines.push(`  static let listPlaces: [String] = [${W.lists.places.map(swiftStr).join(", ")}]`);
    lines.push(`  static let defaultListDestination: String = ${swiftStr(W.lists.default)}`);
    lines.push("  static let kinds: [RegistryWidgetKind] = [");
    for (const k of W.kinds) lines.push(`    RegistryWidgetKind(id: .${swiftCaseName(k.id)}, featureId: ${swiftStr(k.featureId)}, appleKind: ${swiftStr(k.appleKind)}, title: ${L(k.title)}, detail: ${L(k.description)}, options: [${k.options.map((o) => `.${swiftCaseName(o)}`).join(", ")}]),`);
    lines.push("  ]");
    lines.push("  static let options: [RegistryWidgetOption] = [");
    for (const o of W.options) {
      const def = o.default === null ? "nil" : swiftStr(String(o.default));
      const vals = (o.values ?? []).map((v) => `RegistryWidgetOptionValue(id: ${swiftStr(v.id)}, title: ${L(v.title)})`).join(", ");
      lines.push(`    RegistryWidgetOption(id: .${swiftCaseName(o.id)}, type: ${swiftStr(o.type)}, title: ${L(o.title)}, detail: ${LOpt(o.detail)}, defaultValue: ${def}, values: [${vals}]),`);
    }
    lines.push("  ]");
    lines.push("  static let densities: [RegistryWidgetDensity] = [");
    for (const [id, d] of Object.entries(W.density)) {
      lines.push(`    RegistryWidgetDensity(id: .${swiftCaseName(id)}, rowSpacing: ${swiftStr(d.rowSpacing)}, rows: [${Object.entries(d.rows).map(([sz, n]) => `${swiftStr(sz)}: ${n}`).join(", ")}], rowItems: [${d.rowItems.map(swiftStr).join(", ")}]),`);
    }
    lines.push("  ]");
    lines.push("  static let controls: [RegistryWidgetControl] = [");
    for (const c of W.controls) lines.push(`    RegistryWidgetControl(id: .${swiftCaseName(c.id)}, featureId: ${swiftStr(c.featureId)}, title: ${L(c.title)}, iconId: ${swiftStr(c.icon)}, sfSymbol: ${swiftStr(icons.icons[c.icon].sfSymbol)}, action: ${swiftStr(c.action)}),`);
    lines.push("  ]");
    lines.push("  static let relevance: [RegistryWidgetRelevance] = [");
    for (const r of W.relevance) lines.push(`    RegistryWidgetRelevance(id: .${swiftCaseName(r.id)}, kinds: ${kindsOf(r.kinds)}, when: ${swiftOptStr(r.when)}, list: ${swiftOptStr(r.list)}, from: ${swiftOptStr(r.from)}, to: ${swiftOptStr(r.to)}, leadMinutes: ${r.leadMinutes ?? "nil"}, score: ${Number.isInteger(r.score) ? r.score.toFixed(1) : r.score}),`);
    lines.push("  ]");
    lines.push("  static func kind(_ id: RegistryWidgetKindID) -> RegistryWidgetKind { kinds.first { $0.id == id }! }");
    lines.push("  static func option(_ id: RegistryWidgetOptionID) -> RegistryWidgetOption { options.first { $0.id == id }! }");
    lines.push("  static func density(_ id: RegistryWidgetDensityID) -> RegistryWidgetDensity { densities.first { $0.id == id }! }");
    lines.push("  static func control(_ id: RegistryWidgetControlID) -> RegistryWidgetControl { controls.first { $0.id == id }! }");
    lines.push(`  static var allDone: String { ${L(W.copy.allDone)} }`);
    lines.push(`  static var nothingInDo: String { ${L(W.copy.nothingInDo)} }`);
    lines.push(`  static var unlockToSee: String { ${L(W.copy.unlockToSee)} }`);
    lines.push(`  static var signedOut: String { ${L(W.copy.signedOut)} }`);
    // The watch's symbol complication (Swift only: Android has no watch).
    lines.push(`  static var symbolTitle: String { ${L(W.copy.symbolTitle)} }`);
    lines.push(`  static var symbolDetail: String { ${L(W.copy.symbolDetail)} }`);
    for (const f of ["more", "redactedToday"]) {
      const t = L10N.swiftTemplate(BY_KEY, W.copy[f].other);
      lines.push(`  static func ${f}(${t.params}) -> String { ${t.body} }`);
    }
    lines.push("}");
    lines.push("");
  }
}
