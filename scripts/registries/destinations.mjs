import { assert } from "./lib/common.mjs";
import { L, appleKeycaps, swiftCaseDecl, swiftCaseName, swiftCaseRef, swiftStr } from "./lib/swift.mjs";

export function validateDestinations(dests, icons, caps) {
  assert(dests.version === 1, "destinations.json: version must be 1");
  assert(Array.isArray(dests.destinations) && dests.destinations.length > 0, "destinations.json: missing destinations");
  const seenIds = new Set();
  let lastOrder = -1;
  for (const d of dests.destinations) {
    assert(!seenIds.has(d.id), `destinations.json: duplicate id "${d.id}"`);
    seenIds.add(d.id);
    // Embedded destinations (Inbox on Today, Deleted inside Logbook, Faded inside Review) have no sidebar row.
    if (d.visibility === "todayBand" || d.visibility === "logbookTab" || d.visibility === "reviewGroup") {
      assert(d.sidebarOrder === undefined, `destinations.json: ${d.id} is ${d.visibility} and cannot have a sidebarOrder`);
      assert(d.sidebarSection === undefined, `destinations.json: ${d.id} is ${d.visibility} and cannot have a sidebarSection`);
    } else {
      assert(d.sidebarOrder > lastOrder, `destinations.json: sidebarOrder must strictly increase at "${d.id}"`);
      lastOrder = d.sidebarOrder;
      assert(d.sidebarSection === "top" || d.sidebarSection === "bottom", `destinations.json: ${d.id} invalid sidebarSection "${d.sidebarSection}"`);
    }
    assert(typeof d.canHide === "boolean", `destinations.json: ${d.id} missing boolean canHide`);
    assert(typeof d.canMoveSection === "boolean", `destinations.json: ${d.id} missing boolean canMoveSection`);
    // Where Magic Plus / app.newTask makes a task from this list: an inline draft
    // here, an inline draft here on tomorrow, or a jump to Today and a draft there.
    assert(["here", "tomorrow", "today"].includes(d.newTaskTarget), `destinations.json: ${d.id} newTaskTarget must be here, tomorrow or today`);
    assert(typeof d.emptyState?.title === "string" && typeof d.emptyState?.detail === "string", `destinations.json: ${d.id} needs emptyState.title and .detail`);
    assert(d.icon in icons.icons, `destinations.json: ${d.id} unknown icon "${d.icon}"`);
    assert(d.featureId in caps.capabilities, `destinations.json: ${d.id} unknown featureId "${d.featureId}"`);
    assert(d.showsFilterBar === undefined || typeof d.showsFilterBar === "boolean", `destinations.json: ${d.id}.showsFilterBar must be a boolean`);
    // Optional ordered sections a list groups its rows into (Agent stages).
    if (d.groups !== undefined) {
      assert(Array.isArray(d.groups) && d.groups.length > 0, `destinations.json: ${d.id}.groups must be a non-empty array`);
      const seenGroups = new Set();
      for (const g of d.groups) {
        assert(typeof g.id === "string" && !seenGroups.has(g.id), `destinations.json: ${d.id} duplicate or missing group id "${g.id}"`);
        seenGroups.add(g.id);
        assert(typeof g.title === "string" && g.title.length > 0, `destinations.json: ${d.id}.groups.${g.id} needs a title`);
        assert(g.icon === undefined, `destinations.json: ${d.id}.groups.${g.id}: a group has no icon (REVIEW_SPEC §2)`);
        assert(typeof g.detail === "string" && g.detail.length > 0, `destinations.json: ${d.id}.groups.${g.id} needs a detail (the subtitle under its header)`);
      }
    }
  }
  // Primary+digit follows the account's sidebar, so no destination owns a key.
  const digits = dests.digitShortcuts;
  assert(Array.isArray(digits?.modifiers) && digits.modifiers.length > 0, "destinations.json: digitShortcuts.modifiers missing");
  assert(Number.isInteger(digits.max) && digits.max >= 1 && digits.max <= 9, "destinations.json: digitShortcuts.max must be 1-9");
  assert(dests.destinations.some((d) => d.visibility === digits.visibility), `destinations.json: digitShortcuts.visibility "${digits.visibility}" matches no destination`);
  for (const d of dests.destinations) {
    assert(d.shortcut === undefined, `destinations.json: ${d.id} cannot own a shortcut; digitShortcuts numbers the lists`);
  }
  for (const f of ["title", "detail", "pointerDetail", "touchDetail", "syncingTitle"]) {
    assert(typeof dests.genericEmptyState?.[f] === "string", `destinations.json: genericEmptyState.${f} missing`);
  }
  return seenIds;
}


export function swiftDestinations(lines, bundle, ctx) {
  const { icons, dests } = bundle;
  // 6. Destinations
  const emitIdEnum = (typeName, doc, ids) => {
    lines.push(`/// ${doc}`);
    lines.push(`enum ${typeName}: String, CaseIterable, Hashable, Sendable {`);
    const seen = new Set();
    for (const id of ids) {
      const name = swiftCaseName(id);
      assert(!seen.has(name), `${typeName}: IDs collide after Swift case conversion at ${id}`);
      seen.add(name);
      lines.push(`  case ${swiftCaseDecl(id)} = ${swiftStr(id)}`);
    }
    lines.push("}");
    lines.push("");
  };
  ctx.emitIdEnum = emitIdEnum;

  emitIdEnum("RegistryDestinationID", "Canonical smart-list IDs (`registry/destinations.json`).", dests.destinations.map((d) => d.id));
  lines.push("/// Canonical smart-list metadata (`registry/destinations.json`).");
  lines.push("struct RegistryDestination: Sendable, Hashable, Identifiable {");
  lines.push("  let id: RegistryDestinationID");
  lines.push("  let navigationKey: String");
  lines.push("  let serverView: String");
  lines.push("  let title: String");
  lines.push("  let iconId: String");
  lines.push("  let sfSymbol: String");
  lines.push("  let sidebarSection: String");
  lines.push("  let visibility: String");
  lines.push("  let canHide: Bool");
  lines.push("  let canMoveSection: Bool");
  lines.push("  /// The list keeps a manual order.");
  lines.push("  let supportsManualOrder: Bool");
  lines.push("  /// The list takes a Sort By (docs/LIST_SORT_SPEC.md §1).");
  lines.push("  let supportsSort: Bool");
  lines.push("  /// False: the list draws no Starred toggle and no tag chips.");
  lines.push("  let showsFilterBar: Bool");
  lines.push("  /// Where a Magic Plus tap creates the draft on this list: `here`, `tomorrow`");
  lines.push("  /// (here, on tomorrow) or `today` (opens Today first).");
  lines.push("  let newTaskTarget: String");
  lines.push("  let emptyTitle: String");
  lines.push("  let emptyDetail: String");
  lines.push("  let featureId: String");
  lines.push("  /// The list shows on `platform` when its capability ships (ADR 0015).");
  lines.push("  func applies(to platform: String) -> Bool { RegistryCapabilities.isAvailable(featureId, on: platform) }");
  lines.push("}");
  lines.push("");
  lines.push("/// One ordered section of a grouped smart list (`groups` in destinations.json).");
  lines.push("struct RegistryDestinationGroup: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  let title: String");
  lines.push("  /// The subtitle under the group's header.");
  lines.push("  let detail: String");
  lines.push("}");
  lines.push("");
  lines.push("enum RegistryDestinations {");
  lines.push("  static let viewAliases: [String: String] = [");
  for (const [k, v] of Object.entries(dests.viewAliases)) {
    lines.push(`    ${swiftStr(k)}: ${swiftStr(v)},`);
  }
  lines.push("  ]");
  lines.push("");
  lines.push("  static let all: [RegistryDestination] = [");
  for (const d of dests.destinations) {
    lines.push(
      `    RegistryDestination(id: ${swiftCaseRef(d.id)}, navigationKey: ${swiftStr(d.navigationKey)}, serverView: ${swiftStr(d.serverView)}, title: ${L(d.title, d, "title")}, iconId: ${swiftStr(d.icon)}, sfSymbol: ${swiftStr(icons.icons[d.icon].sfSymbol)}, sidebarSection: ${swiftStr(d.sidebarSection ?? "top")}, visibility: ${swiftStr(d.visibility)}, canHide: ${d.canHide ? "true" : "false"}, canMoveSection: ${d.canMoveSection ? "true" : "false"}, supportsManualOrder: ${d.supportsManualOrder ? "true" : "false"}, supportsSort: ${d.supportsSort ? "true" : "false"}, showsFilterBar: ${d.showsFilterBar === false ? "false" : "true"}, newTaskTarget: ${swiftStr(d.newTaskTarget)}, emptyTitle: ${L(d.emptyState.title, d.emptyState, "title")}, emptyDetail: ${L(d.emptyState.detail, d.emptyState, "detail")}, featureId: ${swiftStr(d.featureId)}),`
    );
  }
  lines.push("  ]");
  lines.push("");
  lines.push("  static let byId: [RegistryDestinationID: RegistryDestination] = Dictionary(uniqueKeysWithValues: all.map { ($0.id, $0) })");
  lines.push("  static let byNavigationKey: [String: RegistryDestination] = Dictionary(uniqueKeysWithValues: all.map { ($0.navigationKey, $0) })");
  lines.push("");
  lines.push("  /// Digit shortcuts in order (`digitShortcuts` in destinations.json): the first");
  lines.push("  /// enabled list in the sidebar takes the first one.");
  lines.push("  static let digitShortcuts: [RegistryShortcut] = [");
  for (let n = 1; n <= dests.digitShortcuts.max; n++) {
    const sc = { key: String(n), modifiers: dests.digitShortcuts.modifiers };
    lines.push(`    RegistryShortcut(key: ${swiftStr(sc.key)}, modifiers: [${sc.modifiers.map(swiftStr).join(", ")}], keycaps: [${appleKeycaps(sc).map(swiftStr).join(", ")}], excludePlatforms: []),`);
  }
  lines.push("  ]");
  lines.push("  /// Only lists with this `visibility` take a digit.");
  lines.push(`  static let digitShortcutVisibility: String = ${swiftStr(dests.digitShortcuts.visibility)}`);
  lines.push("");
  lines.push("  /// Ordered row groups per destination id (`groups` in destinations.json).");
  lines.push("  static let groups: [RegistryDestinationID: [RegistryDestinationGroup]] = [");
  for (const d of dests.destinations) {
    if (!d.groups) continue;
    lines.push(`    ${swiftCaseRef(d.id)}: [`);
    for (const g of d.groups) {
      lines.push(`      RegistryDestinationGroup(id: ${swiftStr(g.id)}, title: ${L(g.title, g, "title")}, detail: ${L(g.detail, g, "detail")}),`);
    }
    lines.push("    ],");
  }
  lines.push("  ]");
  lines.push("");
  lines.push("  /// Empty state for a list with no copy of its own (`genericEmptyState`).");
  lines.push("  enum GenericEmpty {");
  const ge = dests.genericEmptyState;
  for (const f of ["title", "detail", "pointerDetail", "touchDetail", "syncingTitle"]) lines.push(`    static let ${f}: String = ${L(ge[f], ge, f)}`);
  lines.push("  }");
  lines.push("}");
  lines.push("");
}
