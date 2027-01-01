import { assert } from "./lib/common.mjs";
import { L, appleKeycaps, camelId, swiftCaseRef, swiftOptStr, swiftStr } from "./lib/swift.mjs";

// The quick editor's ⋯ menu (`contextMenus["task.editorMore"]`,
// docs/TASK_DISCLOSURE_SPEC.md §1 rule 4) groups like the row menu: its Set ▸
// is the row menu's Set ▸, its More ▸ holds the row menu's More ▸, and every
// folded or `more` attribute is reachable (an action that opens it, Star's
// toggle, or the `editorAttributes` slot the shells fill with the rest).
export function checkEditorMoreMenu({ actions, surfaces }) {
  const editor = actions.contextMenus["task.editorMore"];
  const row = actions.contextMenus["task.row"];
  assert(Array.isArray(editor), 'actions.json: missing contextMenus["task.editorMore"] (docs/TASK_DISCLOSURE_SPEC.md §1)');
  const sub = (items, id) => items.find((i) => i.kind === "submenu" && i.id === id);
  const ids = (items) => items.filter((i) => i.kind === "action").map((i) => i.id);
  for (const id of ["set", "more"]) {
    assert(sub(editor, id) && sub(row, id), `actions.json: task.editorMore and task.row both need the ${id} submenu`);
  }
  assert(JSON.stringify(ids(sub(editor, "set").items)) === JSON.stringify(ids(sub(row, "set").items)),
    "actions.json: task.editorMore Set ▸ must list the row menu's Set ▸ actions, in order");
  const editorMore = ids(sub(editor, "more").items);
  for (const id of ids(sub(row, "more").items)) {
    assert(editorMore.includes(id), `actions.json: task.editorMore More ▸ misses the row menu's ${id}`);
  }
  const all = [];
  const walk = (items) => { for (const i of items) { all.push(i); if (i.items) walk(i.items); } };
  walk(editor);
  const actionIds = new Set(all.filter((i) => i.kind === "action").map((i) => i.id));
  const hasSlot = all.some((i) => i.kind === "slot" && i.slot === "editorAttributes");
  for (const attr of surfaces.taskAttributes.filter((a) => a.inline === "folded" || a.inline === "more")) {
    const opener = Object.entries(actions.actions).find(([, a]) => a.opensAttribute === attr.id)?.[0];
    const reachable = (opener && actionIds.has(opener)) || (attr.id === "star" && actionIds.has("task.toggleStar")) || hasSlot;
    assert(reachable, `actions.json: task.editorMore cannot reach the ${attr.id} attribute`);
  }
}

/** Platforms where a shortcut (or one of its `alternates`) is not bound: the parent's `excludePlatforms` plus the alternate's own. */
export function shortcutExcludes(sc, alt) {
  return [...new Set([...(sc.excludePlatforms ?? []), ...(alt?.excludePlatforms ?? [])])];
}

export function validateActions(actions, icons, caps, destIds) {
  assert(actions.version === 1, "actions.json: version must be 1");
  const validMods = new Set(["primary", "alt", "shift", "ctrl"]);
  const validRoles = new Set(["default", "destructive"]);
  const checkShortcut = (actionId, sc) => {
    assert(typeof sc.key === "string" && sc.key.length > 0, `actions.json: ${actionId} shortcut missing key`);
    assert(Array.isArray(sc.modifiers), `actions.json: ${actionId} shortcut modifiers must be array`);
    for (const m of sc.modifiers) assert(validMods.has(m), `actions.json: ${actionId} unknown modifier "${m}"`);
    if (sc.key === "space" && !sc.globalCapture) {
      assert(false, `actions.json: ${actionId} binds space without globalCapture (forbidden on task rows)`);
    }
  };

  for (const [id, a] of Object.entries(actions.actions)) {
    assert(typeof a.title === "string" && a.title.length > 0, `actions.json: ${id} missing title`);
    assert(a.icon in icons.icons, `actions.json: ${id} unknown icon "${a.icon}"`);
    assert(validRoles.has(a.role), `actions.json: ${id} invalid role "${a.role}"`);
    assert(a.featureId in caps.capabilities, `actions.json: ${id} unknown featureId "${a.featureId}"`);
    if (a.shortcut) {
      checkShortcut(id, a.shortcut);
      for (const alt of a.shortcut.alternates ?? []) checkShortcut(id, alt);
    }
    for (const dest of [...(a.availability?.excludeDestinations ?? []), ...(a.availability?.onlyDestinations ?? [])]) {
      assert(destIds.has(dest), `actions.json: ${id} references unknown destination "${dest}"`);
    }
  }

  const checkMenuItems = (menuName, items) => {
    assert(Array.isArray(items) && items.length > 0, `actions.json: menu ${menuName} must be non-empty`);
    for (const item of items) {
      if (item.kind === "action") {
        assert(item.id in actions.actions, `actions.json: menu ${menuName} references unknown action "${item.id}"`);
        if (item.titleField !== undefined) {
          assert(typeof actions.actions[item.id][item.titleField] === "string", `actions.json: menu ${menuName} item ${item.id} titleField "${item.titleField}" is not a title of that action`);
        }
      } else if (item.kind === "destination") {
        assert(destIds.has(item.id), `actions.json: menu ${menuName} references unknown destination "${item.id}"`);
      } else if (item.kind === "submenu") {
        assert(item.icon in icons.icons, `actions.json: submenu ${menuName}.${item.id} unknown icon "${item.icon}"`);
        checkMenuItems(`${menuName}.${item.id}`, item.items);
      } else if (item.kind === "divider" || item.kind === "slot") {
        // ok
      } else {
        assert(false, `actions.json: menu ${menuName} unknown item kind "${item.kind}"`);
      }
    }
  };
  for (const [name, items] of Object.entries(actions.contextMenus)) checkMenuItems(name, items);
  // The menu bar (ADR 0015): one composition, each shell maps `system` menus
  // onto its own (App, File, View, Help) and adds the rest as new menus.
  const validSystemMenus = new Set(["app", "file", "edit", "view", "window", "help"]);
  assert(Array.isArray(actions.menuBar) && actions.menuBar.length > 0, "actions.json: menuBar missing");
  const menuIds = new Set();
  for (const m of actions.menuBar) {
    assert(!menuIds.has(m.id), `actions.json: duplicate menuBar menu "${m.id}"`);
    menuIds.add(m.id);
    assert(typeof m.title === "string" && m.title.length > 0, `actions.json: menuBar.${m.id} missing title`);
    if (m.system !== undefined) assert(validSystemMenus.has(m.system), `actions.json: menuBar.${m.id} unknown system menu "${m.system}"`);
    checkMenuItems(`menuBar.${m.id}`, m.items);
  }

  assert(actions.swipeActions.featureId in caps.capabilities, "actions.json: swipeActions unknown featureId");
  for (const id of [...actions.swipeActions.leading, ...actions.swipeActions.trailing]) {
    assert(id in actions.actions, `actions.json: swipeActions references unknown action "${id}"`);
  }
  // The watch's own slots: its rows offer the wrist's quick verbs (complete,
  // tomorrow, Today), not the phone's Select and Delete.
  for (const ctx of ["today", "list"]) {
    const slots = actions.swipeActions.watch?.[ctx];
    assert(slots && Array.isArray(slots.leading) && Array.isArray(slots.trailing), `actions.json: swipeActions.watch.${ctx} needs leading and trailing`);
    for (const id of [...slots.leading, ...slots.trailing]) {
      assert(id in actions.actions, `actions.json: swipeActions.watch.${ctx} references unknown action "${id}"`);
    }
  }
  for (const grp of actions.shortcutsSheet) {
    for (const id of grp.actionIds) {
      assert(id in actions.actions, `actions.json: shortcutsSheet.${grp.id} references unknown action "${id}"`);
    }
  }
}


export function swiftActions(lines, bundle, ctx) {
  const { icons, dests, actions } = bundle;
  const { emitIdEnum } = ctx;
  // 7. Actions & Shortcuts Sheet
  emitIdEnum("RegistryActionID", "Canonical action IDs (`registry/actions.json` `actions`).", Object.keys(actions.actions));
  emitIdEnum("RegistryContextMenuID", "Canonical context-menu IDs (`registry/actions.json` `contextMenus`).", Object.keys(actions.contextMenus));
  emitIdEnum("RegistryMenuBarID", "Canonical menu-bar menu IDs (`registry/actions.json` `menuBar`).", actions.menuBar.map((m) => m.id));
  lines.push("/// Generated shortcut-sheet entry (`registry/actions.json`).");
  lines.push("struct RegistryShortcutEntry: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  let actionId: RegistryActionID");
  lines.push("  let label: String");
  lines.push("  let keycaps: [String]");
  lines.push("  let excludePlatforms: [String]");
  lines.push("}");
  lines.push("");
  lines.push("/// A platform-neutral shortcut (`primary` is ⌘ on Apple, Ctrl elsewhere).");
  lines.push("struct RegistryShortcut: Sendable, Hashable {");
  lines.push("  let key: String");
  lines.push("  let modifiers: [String]");
  lines.push("  let keycaps: [String]");
  lines.push("  let excludePlatforms: [String]");
  lines.push("  /// Extra bindings for the same action (a menu item shows only one).");
  lines.push("  var alternates: [RegistryShortcut] = []");
  lines.push("}");
  lines.push("");
  lines.push("/// Where an action applies (`availability` in `registry/actions.json`).");
  lines.push("/// Empty `platforms` means every platform.");
  lines.push("struct RegistryActionAvailability: Sendable, Hashable {");
  lines.push("  let selection: String");
  lines.push("  let platforms: [String]");
  lines.push("  let excludeDestinations: [RegistryDestinationID]");
  lines.push("  let onlyDestinations: [RegistryDestinationID]");
  lines.push("  let requiresRecurrence: Bool");
  lines.push("  /// The action's capability (`featureId`); a menu hides it where it does not ship.");
  lines.push("  let featureId: String");
  lines.push("}");
  lines.push("");
  lines.push("/// One item in a context menu or menu-bar menu (`registry/actions.json`).");
  lines.push("/// `kind` is `action`, `destination`, `submenu`, `divider` or `slot` (the shell fills a slot).");
  lines.push("struct RegistryMenuItem: Sendable, Hashable, Identifiable {");
  lines.push("  let kind: String");
  lines.push("  let id: String");
  lines.push("  let actionId: RegistryActionID?");
  lines.push("  let title: String?");
  lines.push("  let sfSymbol: String?");
  lines.push("  let items: [RegistryMenuItem]");
  lines.push("}");
  lines.push("");
  lines.push("/// One menu-bar menu. `system` names the platform menu it merges into (app, file, view, help).");
  lines.push("struct RegistryMenu: Sendable, Hashable, Identifiable {");
  lines.push("  let id: RegistryMenuBarID");
  lines.push("  let title: String");
  lines.push("  let system: String?");
  lines.push("  let items: [RegistryMenuItem]");
  lines.push("}");
  lines.push("");
  const destById = new Map(dests.destinations.map((d) => [d.id, d]));
  const menuItem = (item, idx) => {
    if (item.kind === "action") {
      const a = actions.actions[item.id];
      const field = item.titleField ?? "title";
      return `RegistryMenuItem(kind: "action", id: ${swiftStr(item.id)}, actionId: ${swiftCaseRef(item.id)}, title: ${L(a[field], a, field)}, sfSymbol: ${swiftStr(icons.icons[a.icon].sfSymbol)}, items: [])`;
    }
    if (item.kind === "destination") {
      const d = destById.get(item.id);
      return `RegistryMenuItem(kind: "destination", id: ${swiftStr(item.id)}, actionId: nil, title: ${L(d.title, d, "title")}, sfSymbol: ${swiftStr(icons.icons[d.icon].sfSymbol)}, items: [])`;
    }
    if (item.kind === "submenu") {
      return `RegistryMenuItem(kind: "submenu", id: ${swiftStr(item.id)}, actionId: nil, title: ${L(item.title, item, "title")}, sfSymbol: ${swiftStr(icons.icons[item.icon].sfSymbol)}, items: [${item.items.map(menuItem).join(", ")}])`;
    }
    if (item.kind === "slot") return `RegistryMenuItem(kind: "slot", id: ${swiftStr(item.slot)}, actionId: nil, title: nil, sfSymbol: nil, items: [])`;
    return `RegistryMenuItem(kind: "divider", id: ${swiftStr(`divider.${idx}`)}, actionId: nil, title: nil, sfSymbol: nil, items: [])`;
  };
  lines.push("enum RegistryActions {");
  lines.push("  static let titles: [RegistryActionID: String] = [");
  for (const [id, a] of Object.entries(actions.actions)) {
    lines.push(`    ${swiftCaseRef(id)}: ${L(a.title, a, "title")},`);
  }
  lines.push("  ]");
  lines.push("");
  lines.push("  static let sfSymbols: [RegistryActionID: String] = [");
  for (const [id, a] of Object.entries(actions.actions)) {
    lines.push(`    ${swiftCaseRef(id)}: ${swiftStr(icons.icons[a.icon].sfSymbol)},`);
  }
  lines.push("  ]");
  lines.push("");
  const altFields = ["desktopTitle", "activeTitle", "pluralTitle", "addTitle", "removeTitle", "shortTitle"];
  lines.push("  /// Other titles of an action: `desktopTitle`, `activeTitle` (state on), `pluralTitle`, `addTitle`, `removeTitle`, `shortTitle` (compact buttons).");
  lines.push("  static let alternateTitles: [RegistryActionID: [String: String]] = [");
  for (const [id, a] of Object.entries(actions.actions)) {
    const pairs = altFields.filter((f) => typeof a[f] === "string").map((f) => `${swiftStr(f)}: ${L(a[f], a, f)}`);
    if (pairs.length) lines.push(`    ${swiftCaseRef(id)}: [${pairs.join(", ")}],`);
  }
  lines.push("  ]");
  lines.push("");
  lines.push("  static let shortcuts: [RegistryActionID: RegistryShortcut] = [");
  for (const [id, a] of Object.entries(actions.actions)) {
    if (!a.shortcut) continue;
    const sc = a.shortcut;
    // An alternate is excluded where its parent is, plus its own `excludePlatforms`.
    const one = (k) => `RegistryShortcut(key: ${swiftStr(k.key)}, modifiers: [${k.modifiers.map(swiftStr).join(", ")}], keycaps: [${appleKeycaps(k).map(swiftStr).join(", ")}], excludePlatforms: [${shortcutExcludes(sc, k).map(swiftStr).join(", ")}]`;
    const alts = (sc.alternates ?? []).map((k) => `${one(k)})`);
    lines.push(`    ${swiftCaseRef(id)}: ${one(sc)}${alts.length ? `, alternates: [${alts.join(", ")}]` : ""}),`);
  }
  lines.push("  ]");
  lines.push("");
  lines.push("  /// The task attribute whose picker an action opens (`opensAttribute`, ADR 0029).");
  lines.push("  /// Every entry point for an attribute (pill, page row, context menu, menu bar,");
  lines.push("  /// shortcut) runs this action, so all of them open the same picker.");
  lines.push("  static let opensAttribute: [RegistryActionID: RegistryTaskAttributeID] = [");
  for (const [id, a] of Object.entries(actions.actions)) {
    if (a.opensAttribute !== undefined) lines.push(`    ${swiftCaseRef(id)}: ${swiftCaseRef(a.opensAttribute)},`);
  }
  lines.push("  ]");
  lines.push("  /// The action that opens the picker for `attributeId`, or nil for an attribute with no picker.");
  lines.push("  static func action(opening attributeId: RegistryTaskAttributeID) -> RegistryActionID? {");
  lines.push("    opensAttribute.first(where: { $0.value == attributeId })?.key");
  lines.push("  }");
  lines.push("");
  lines.push("  /// Actions whose `role` is `destructive` (red in menus).");
  lines.push("  static let destructive: Set<RegistryActionID> = [");
  for (const [id, a] of Object.entries(actions.actions)) {
    if (a.role === "destructive") lines.push(`    ${swiftCaseRef(id)},`);
  }
  lines.push("  ]");
  lines.push("");
  lines.push("  static let availability: [RegistryActionID: RegistryActionAvailability] = [");
  for (const [id, a] of Object.entries(actions.actions)) {
    const av = a.availability ?? {};
    const arr = (v) => `[${(v ?? []).map(swiftStr).join(", ")}]`;
    const destArr = (v) => `[${(v ?? []).map(swiftCaseRef).join(", ")}]`;
    lines.push(`    ${swiftCaseRef(id)}: RegistryActionAvailability(selection: ${swiftStr(av.selection ?? "any")}, platforms: ${arr(av.platforms)}, excludeDestinations: ${destArr(av.excludeDestinations)}, onlyDestinations: ${destArr(av.onlyDestinations)}, requiresRecurrence: ${av.requiresRecurrence === true}, featureId: ${swiftStr(a.featureId)}),`);
  }
  lines.push("  ]");
  lines.push("");
  lines.push("  /// Task-row swipe slots (`swipeActions`, ADR 0083). The first action of");
  lines.push("  /// each edge is the full swipe from that edge.");
  lines.push(`  static let swipeLeading: [RegistryActionID] = [${actions.swipeActions.leading.map(swiftCaseRef).join(", ")}]`);
  lines.push(`  static let swipeTrailing: [RegistryActionID] = [${actions.swipeActions.trailing.map(swiftCaseRef).join(", ")}]`);
  lines.push("  /// The watch's swipe slots (`swipeActions.watch`): rows on Today, and rows");
  lines.push("  /// on every other list.");
  for (const ctx of ["today", "list"]) {
    const cap = ctx[0].toUpperCase() + ctx.slice(1);
    lines.push(`  static let watchSwipe${cap}Leading: [RegistryActionID] = [${actions.swipeActions.watch[ctx].leading.map(swiftCaseRef).join(", ")}]`);
    lines.push(`  static let watchSwipe${cap}Trailing: [RegistryActionID] = [${actions.swipeActions.watch[ctx].trailing.map(swiftCaseRef).join(", ")}]`);
  }
  lines.push("");
  lines.push("  static let contextMenus: [RegistryContextMenuID: [RegistryMenuItem]] = [");
  for (const [name, items] of Object.entries(actions.contextMenus)) {
    lines.push(`    ${swiftCaseRef(name)}: [`);
    items.forEach((it, i) => lines.push(`      ${menuItem(it, i)},`));
    lines.push("    ],");
  }
  lines.push("  ]");
  lines.push("");
  lines.push("  static let menuBar: [RegistryMenu] = [");
  for (const m of actions.menuBar) {
    lines.push(`    RegistryMenu(id: ${swiftCaseRef(m.id)}, title: ${L(m.title, m, "title")}, system: ${swiftOptStr(m.system)}, items: [`);
    m.items.forEach((it, i) => lines.push(`      ${menuItem(it, i)},`));
    lines.push("    ]),");
  }
  lines.push("  ]");
  lines.push("");
  for (const grp of actions.shortcutsSheet) {
    lines.push(`  static let shortcuts${camelId("_" + grp.id)}Title: String = ${L(grp.title, grp, "title")}`);
    lines.push(`  static let shortcuts${camelId("_" + grp.id)}: [RegistryShortcutEntry] = [`);
    for (const actionId of grp.actionIds) {
      const a = actions.actions[actionId];
      if (!a.shortcut) continue;
      const excl = shortcutExcludes(a.shortcut).map(swiftStr).join(", ");
      const primaryCaps = appleKeycaps(a.shortcut).map(swiftStr).join(", ");
      lines.push(`    RegistryShortcutEntry(id: ${swiftStr(actionId)}, actionId: ${swiftCaseRef(actionId)}, label: ${L(a.title, a, "title")}, keycaps: [${primaryCaps}], excludePlatforms: [${excl}]),`);
      for (const [idx, alt] of (a.shortcut.alternates ?? []).entries()) {
        const altCaps = appleKeycaps(alt).map(swiftStr).join(", ");
        const altExcl = shortcutExcludes(a.shortcut, alt).map(swiftStr).join(", ");
        lines.push(`    RegistryShortcutEntry(id: ${swiftStr(`${actionId}.alt${idx}`)}, actionId: ${swiftCaseRef(actionId)}, label: ${L(a.title, a, "title")}, keycaps: [${altCaps}], excludePlatforms: [${altExcl}]),`);
      }
    }
    lines.push("  ]");
  }
  lines.push("}");
  lines.push("");
}
