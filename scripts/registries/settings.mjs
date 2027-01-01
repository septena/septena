import { assert } from "./lib/common.mjs";
import { BY_KEY, L, LOpt, swiftStr } from "./lib/swift.mjs";
import * as L10N from "./l10n.mjs";

export function validateSettings(settings, entities, icons, caps) {
  assert(settings.version === 2, "settings.json: version must be 2");
  assert(/^https:\/\/[^\s]+[^/\s]$/.test(settings.helpURL ?? ""), "settings.json: helpURL must be an https URL with no trailing slash");
  assert(/^https:\/\/[^\s]+[^/\s]$/.test(settings.changelogURL ?? ""), "settings.json: changelogURL must be an https URL with no trailing slash");
  assert(/^https:\/\/[^\s]+[^/\s]$/.test(settings.communityURL ?? ""), "settings.json: communityURL must be an https URL with no trailing slash");
  assert(/^https:\/\/[^\s]+[^/\s]$/.test(settings.sourceURL ?? ""), "settings.json: sourceURL must be an https URL with no trailing slash");
  const validTypes = new Set(["bool", "int", "enum", "string", "string[]", "record"]);
  const validScopes = new Set(["synced", "device"]);
  const validPlatforms = new Set(caps.platforms);
  const validPresentations = new Set(["card", "inline"]);
  // betaTester: the account is in the beta, by code or open (GET /v1/beta member, ADR 0078).
  const validVisibilities = new Set(["always", "signedIn", "signedOut", "whenNonEmpty", "minAppleOS27", "debugOnly", "betaTester"]);

  for (const [key, def] of Object.entries(settings.keys)) {
    assert(validScopes.has(def.scope), `settings.json: ${key} invalid scope "${def.scope}"`);
    assert(validTypes.has(def.type), `settings.json: ${key} invalid type "${def.type}"`);
    assert(def.featureId in caps.capabilities, `settings.json: ${key} unknown featureId "${def.featureId}"`);
    assert(Array.isArray(def.platforms) && def.platforms.length > 0, `settings.json: ${key} missing platforms`);
    for (const p of def.platforms) assert(validPlatforms.has(p), `settings.json: ${key} unknown platform "${p}"`);
    if (def.enum !== undefined) {
      assert(def.enum in entities.enums, `settings.json: ${key} unknown enum "${def.enum}"`);
    }
    if (def.format !== undefined) {
      assert(def.format in entities.patterns, `settings.json: ${key} unknown format "${def.format}"`);
    }
    if (def.options !== undefined) {
      assert(Array.isArray(def.options) && def.options.length > 0, `settings.json: ${key} options must be non-empty array`);
      for (const opt of def.options) {
        assert(typeof opt.value === "string" && opt.value.length > 0, `settings.json: ${key} option missing value`);
        assert(typeof opt.title === "string" && opt.title.length > 0, `settings.json: ${key} option missing title`);
        if (opt.featureId !== undefined) {
          assert(opt.featureId in caps.capabilities, `settings.json: ${key} option ${opt.value} unknown featureId "${opt.featureId}"`);
        }
      }
    }
  }

  assert(Array.isArray(settings.desktopTabs) && settings.desktopTabs.length > 0, "settings.json: missing desktopTabs");
  const tabIds = new Set();
  for (const tab of settings.desktopTabs) {
    assert(!tabIds.has(tab.id), `settings.json: duplicate desktopTab "${tab.id}"`);
    tabIds.add(tab.id);
    assert(tab.icon in icons.icons, `settings.json: desktopTab ${tab.id} unknown icon "${tab.icon}"`);
    assert(tab.featureId in caps.capabilities, `settings.json: desktopTab ${tab.id} unknown featureId "${tab.featureId}"`);
  }

  // mz (2026-11-22): AI is never drawn with sparkles, on any platform.
  // One exception, chosen by mz on 2026-11-24: the "added by agent" mark is
  // SF `text.bubble.badge.sparkles` (a text bubble with a small sparkles
  // badge). Material and Lucide stay sparkle-free.
  const SPARKLES_ALLOWED = new Set(["task.added_by_agent:sfSymbol"]);
  for (const [id, icon] of Object.entries(icons.icons)) {
    if (!/(^|[._])(ai|agent|agents|claude)([._]|$)/.test(id)) continue;
    for (const family of ["sfSymbol", "material", "lucide"]) {
      if (SPARKLES_ALLOWED.has(`${id}:${family}`)) continue;
      assert(!/sparkle|auto_awesome/.test(icon[family] ?? ""), `icons.json: ${id} uses a sparkles glyph; AI icons never use sparkles`);
    }
  }
  assert(Array.isArray(settings.pages) && settings.pages.length > 0, "settings.json: missing pages");
  const pagesById = new Map();
  for (const page of settings.pages) {
    assert(!pagesById.has(page.id), `settings.json: duplicate page "${page.id}"`);
    assert(page.depth === 1 || page.depth === 2, `settings.json: page ${page.id} depth must be 1 or 2`);
    assert(page.icon in icons.icons, `settings.json: page ${page.id} unknown icon "${page.icon}"`);
    assert(page.featureId in caps.capabilities, `settings.json: page ${page.id} unknown featureId "${page.featureId}"`);
    if (page.platforms !== undefined) {
      for (const p of page.platforms) assert(validPlatforms.has(p), `settings.json: page ${page.id} unknown platform "${p}"`);
    }
    assert(Array.isArray(page.sections) && page.sections.length > 0, `settings.json: page ${page.id} must have >= 1 section`);
    pagesById.set(page.id, page);
  }

  const seenSettingKeys = new Set();
  const seenSurfaces = new Set();
  const linkedPages = new Set();

  const validateItem = (ctx, item, allowPageDepths) => {
    if (item.icon !== undefined) assert(item.icon in icons.icons, `settings.json: ${ctx} unknown icon "${item.icon}"`);
    if (item.featureId !== undefined) assert(item.featureId in caps.capabilities, `settings.json: ${ctx} unknown featureId "${item.featureId}"`);
    if (item.platforms !== undefined) {
      for (const p of item.platforms) assert(validPlatforms.has(p), `settings.json: ${ctx} unknown platform "${p}"`);
    }
    if (item.platformsReason !== undefined) {
      assert(Array.isArray(item.platforms) && typeof item.platformsReason === "string" && item.platformsReason.trim().length > 0, `settings.json: ${ctx} platformsReason needs platforms and a non-empty reason`);
    }
    if (item.visibility !== undefined) {
      assert(validVisibilities.has(item.visibility), `settings.json: ${ctx} invalid visibility "${item.visibility}"`);
    }
    assert(item.desktopInline === undefined, `settings.json: ${ctx} desktopInline is removed; every surface shares the same subpages`);
    if (item.kind === "setting") {
      assert(item.key in settings.keys, `settings.json: ${ctx} references unknown setting "${item.key}"`);
      assert(settings.keys[item.key].ui !== false, `settings.json: ${ctx} references internal ui:false setting "${item.key}"`);
      assert(!seenSettingKeys.has(item.key), `settings.json: duplicate setting "${item.key}" at ${ctx}`);
      seenSettingKeys.add(item.key);
    } else if (item.kind === "customSurface") {
      assert(typeof item.surface === "string" && item.surface.length > 0, `settings.json: ${ctx} customSurface missing surface`);
      assert(!seenSurfaces.has(item.surface), `settings.json: duplicate customSurface "${item.surface}" at ${ctx}`);
      seenSurfaces.add(item.surface);
      if (item.ownsKeys !== undefined) {
        assert(Array.isArray(item.ownsKeys), `settings.json: ${ctx} ownsKeys must be array`);
        for (const k of item.ownsKeys) {
          assert(k in settings.keys, `settings.json: ${ctx} ownsKeys references unknown setting "${k}"`);
          assert(!seenSettingKeys.has(k), `settings.json: duplicate setting "${k}" (via ownsKeys) at ${ctx}`);
          seenSettingKeys.add(k);
        }
      }
    } else if (item.kind === "pageLink") {
      const target = pagesById.get(item.page);
      assert(target !== undefined, `settings.json: ${ctx} pageLink references unknown page "${item.page}"`);
      assert(allowPageDepths.has(target.depth), `settings.json: ${ctx} cannot link to depth-${target.depth} page "${item.page}"`);
      linkedPages.add(item.page);
      if (item.surface !== undefined) {
        assert(!seenSurfaces.has(item.surface), `settings.json: duplicate surface "${item.surface}" at ${ctx}`);
        seenSurfaces.add(item.surface);
      }
    } else {
      assert(false, `settings.json: ${ctx} unknown item kind "${item.kind}"`);
    }
  };

  assert(Array.isArray(settings.rootGroups) && settings.rootGroups.length > 0, "settings.json: missing rootGroups");
  const seenGroupIds = new Set();
  for (const grp of settings.rootGroups) {
    assert(!seenGroupIds.has(grp.id), `settings.json: duplicate rootGroup "${grp.id}"`);
    seenGroupIds.add(grp.id);
    assert(validPresentations.has(grp.mobilePresentation), `settings.json: rootGroup ${grp.id} invalid mobilePresentation`);
    assert(grp.desktopTab === undefined, `settings.json: rootGroup ${grp.id} desktopTab is removed; each desktop tab is the depth-1 page with its id`);
    assert(Array.isArray(grp.items) && grp.items.length > 0, `settings.json: rootGroup ${grp.id} must have >= 1 item`);
    for (const item of grp.items) {
      // mz (2026-11-27): the top level holds only navigation rows, one per
      // place. Every setting lives on a page.
      assert(item.kind === "pageLink", `settings.json: rootGroup ${grp.id} holds a ${item.kind}; the top level holds only page links`);
      validateItem(`rootGroup.${grp.id}`, item, new Set([1]));
    }
  }
  // The mobile root and the desktop sidebar list the same places in the same
  // order: each desktop tab is the depth-1 page with its id, and the root
  // rows link those pages in tab order.
  const rootPages = settings.rootGroups.flatMap((g) => g.items.map((i) => i.page));
  const tabOrder = settings.desktopTabs.map((t) => t.id);
  assert(JSON.stringify(rootPages) === JSON.stringify(tabOrder), `settings.json: root rows (${rootPages.join(", ")}) must match desktopTabs order (${tabOrder.join(", ")})`);
  for (const page of settings.pages) {
    if (page.depth === 1) assert(tabIds.has(page.id), `settings.json: depth-1 page "${page.id}" is not a desktop tab`);
  }
  const cardGroups = settings.rootGroups.filter((g) => g.mobilePresentation === "card");
  const identityTabs = settings.desktopTabs.filter((t) => t.group === "identity").map((t) => t.id);
  assert(JSON.stringify(cardGroups.flatMap((g) => g.items.map((i) => i.page))) === JSON.stringify(identityTabs), "settings.json: the card root group must link exactly the identity desktop tabs");

  for (const page of settings.pages) {
    const allowedChildDepths = page.depth === 1 ? new Set([2]) : new Set();
    for (const sec of page.sections) {
      assert(Array.isArray(sec.items) && sec.items.length > 0, `settings.json: section ${page.id}.${sec.id} must have >= 1 item`);
      if (sec.platforms !== undefined) {
        for (const p of sec.platforms) assert(validPlatforms.has(p), `settings.json: section ${page.id}.${sec.id} unknown platform "${p}"`);
      }
      for (const item of sec.items) validateItem(`page.${page.id}.${sec.id}`, item, allowedChildDepths);
      // A sheet section is not drawn on the page: the page shows an add
      // button (addLabel, addIcon) that opens the section in a sheet.
      if (sec.presentation !== undefined) {
        assert(sec.presentation === "sheet", `settings.json: section ${page.id}.${sec.id} presentation must be "sheet"`);
        assert(typeof sec.addLabel === "string" && sec.addLabel.length > 0, `settings.json: sheet section ${page.id}.${sec.id} needs addLabel`);
        assert(typeof sec.addIcon === "string" && icons.icons[sec.addIcon], `settings.json: sheet section ${page.id}.${sec.id} addIcon "${sec.addIcon}" is not in icons.json`);
        assert(typeof sec.header === "string", `settings.json: sheet section ${page.id}.${sec.id} needs a header (the sheet title)`);
      } else {
        assert(sec.addLabel === undefined && sec.addIcon === undefined, `settings.json: section ${page.id}.${sec.id} has addLabel/addIcon but is not a sheet`);
      }
    }
  }

  for (const page of settings.pages) {
    assert(linkedPages.has(page.id), `settings.json: orphan page "${page.id}" is never linked`);
  }
  for (const [key, def] of Object.entries(settings.keys)) {
    if (def.ui === false) continue;
    assert(seenSettingKeys.has(key), `settings.json: UI setting "${key}" is never referenced in rootGroups or pages`);
  }

  // `copy`: the words a custom surface or a status line spells out, keyed by
  // the surface id (or statusKey) and then by a copy id (#260, #370).
  const statusKeys = new Set(
    [...settings.rootGroups.flatMap((g) => g.items), ...settings.pages.flatMap((pg) => pg.sections.flatMap((s) => s.items))]
      .map((i) => i.statusKey).filter(Boolean),
  );
  for (const [owner, entries] of Object.entries(settings.copy ?? {})) {
    assert(seenSurfaces.has(owner) || statusKeys.has(owner), `settings.json: copy "${owner}" names no surface or statusKey`);
    assert(Array.isArray(entries) && entries.length > 0, `settings.json: copy "${owner}" must be a non-empty array`);
    const ids = new Set();
    for (const e of entries) {
      assert(typeof e.id === "string" && /^[a-zA-Z][a-zA-Z0-9]*$/.test(e.id), `settings.json: copy "${owner}" has an invalid id "${e.id}"`);
      assert(!ids.has(e.id), `settings.json: copy "${owner}" duplicate id "${e.id}"`);
      ids.add(e.id);
      assert(e.swiftFunction === undefined || (e.swiftFunction === true && L10N.placeholdersOf(e.label).length > 0), `settings.json: copy ${owner}.${e.id} swiftFunction needs a label with placeholders`);
      assert(typeof e.label === "string" && e.label.trim().length > 0, `settings.json: copy ${owner}.${e.id} needs a label`);
      assert(!/[–—]/.test(e.label), `settings.json: copy ${owner}.${e.id} contains an em or en dash`);
    }
  }
}


export function swiftSettings(lines, bundle, ctx) {
  const { icons, settings } = bundle;
  // 5. Settings
  const syncedKeys = Object.entries(settings.keys).filter(([, v]) => v.scope === "synced").map(([k]) => k);
  const optStr = (v) => (v === undefined || v === null ? "nil" : swiftStr(v));
  const optInt = (v) => (v === undefined || v === null ? "nil" : String(v));
  const optArr = (arr) => (arr === undefined || arr === null ? "nil" : `[${arr.map(swiftStr).join(", ")}]`);
  // A label or detail with `{name}` placeholders becomes a function
  // (`RegistrySettings.<surface><Field>(name:)`); the item field is nil.
  const settingsTemplates = [];
  const camel = (id) => id.replace(/[_.-]([a-z0-9])/g, (_, c) => c.toUpperCase());
  const itemText = (item, field) => {
    const v = item[field];
    if (typeof v === "string" && L10N.placeholdersOf(v).length > 0) {
      const name = camel(item.surface ?? item.key ?? item.page) + field[0].toUpperCase() + field.slice(1);
      const t = L10N.swiftTemplate(BY_KEY, item.l10nKeys?.[field] ?? v);
      settingsTemplates.push(`  static func ${name}(${t.params}) -> String { ${t.body} }`);
      return "nil";
    }
    return LOpt(v, item, field);
  };
  // An item's capability: its own, else its setting key's, else the page it
  // opens, else the page it sits on (ADR 0015 gating).
  const pageFeature = Object.fromEntries(settings.pages.map((pg) => [pg.id, pg.featureId]));
  const itemFeature = (item, onPage) =>
    item.featureId ?? (item.key ? settings.keys[item.key]?.featureId : undefined) ?? (item.page ? pageFeature[item.page] : undefined) ?? onPage?.featureId ?? null;
  const emitItem = (item, onPage) => {
    const iconId = item.icon ?? null;
    const sf = iconId ? icons.icons[iconId].sfSymbol : null;
    return `RegistrySettingsItem(kind: ${swiftStr(item.kind)}, key: ${optStr(item.key)}, page: ${optStr(item.page)}, surface: ${optStr(item.surface)}, label: ${itemText(item, "label")}, detail: ${itemText(item, "detail")}, iconId: ${optStr(iconId)}, sfSymbol: ${optStr(sf)}, statusKey: ${optStr(item.statusKey)}, visibility: ${swiftStr(item.visibility ?? "always")}, platforms: ${optArr(item.platforms)}, featureId: ${optStr(itemFeature(item, onPage))})`;
  };

  lines.push("/// Desktop Settings sidebar tab descriptor (`registry/settings.json`).");
  lines.push("struct RegistrySettingsTab: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  let title: String");
  lines.push("  let iconId: String");
  lines.push("  let sfSymbol: String");
  lines.push("  let group: String");
  lines.push("  let paletteSlot: Int?");
  lines.push("  let featureId: String");
  lines.push("  /// The tab shows on `platform` when its capability ships (ADR 0015).");
  lines.push("  func applies(to platform: String) -> Bool { RegistryCapabilities.isAvailable(featureId, on: platform) }");
  lines.push("}");
  lines.push("");
  lines.push("/// Choice option descriptor for enum/bounded settings (`registry/settings.json`).");
  lines.push("struct RegistrySettingsOption: Sendable, Hashable, Identifiable {");
  lines.push("  let value: String");
  lines.push("  let title: String");
  lines.push("  /// A capability (`capabilities.json`) the option needs; nil when every platform has it.");
  lines.push("  var featureId: String? = nil");
  lines.push("  var id: String { value }");
  lines.push("  func applies(to platform: String) -> Bool { featureId.map { RegistryCapabilities.isAvailable($0, on: platform) } ?? true }");
  lines.push("}");
  lines.push("");
  lines.push("/// One item in a Settings root group or page section (`registry/settings.json`).");
  lines.push("struct RegistrySettingsItem: Sendable, Hashable, Identifiable {");
  lines.push("  let kind: String");
  lines.push("  let key: String?");
  lines.push("  let page: String?");
  lines.push("  let surface: String?");
  lines.push("  let label: String?");
  lines.push("  let detail: String?");
  lines.push("  let iconId: String?");
  lines.push("  let sfSymbol: String?");
  lines.push("  let statusKey: String?");
  lines.push("  let visibility: String");
  lines.push("  let platforms: [String]?");
  lines.push("  let featureId: String?");
  lines.push("  var id: String { \"\\(kind):\\(key ?? page ?? surface ?? label ?? \"item\")\" }");
  lines.push("  /// The item shows on `platform`: listed there and its capability ships (ADR 0015).");
  lines.push("  func applies(to platform: String) -> Bool { (platforms?.contains(platform) ?? true) && featureId.map { RegistryCapabilities.isAvailable($0, on: platform) } != false }");
  lines.push("}");
  lines.push("");
  lines.push("/// One root-level group in mobile Settings (`registry/settings.json`).");
  lines.push("struct RegistrySettingsGroup: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  let header: String?");
  lines.push("  let mobilePresentation: String");
  lines.push("  let items: [RegistrySettingsItem]");
  lines.push("}");
  lines.push("");
  lines.push("/// One section inside a pushed Settings page (`registry/settings.json`).");
  lines.push("struct RegistrySettingsSection: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  let header: String?");
  lines.push("  let footer: String?");
  lines.push("  /// The footer while signed in, when it differs (`footerSignedIn`, #1256).");
  lines.push("  let footerSignedIn: String?");
  lines.push("  let platforms: [String]?");
  lines.push("  /// `sheet`: the page shows an add button (`addLabel`, `addSFSymbol`) that opens this section.");
  lines.push("  let presentation: String?");
  lines.push("  let addLabel: String?");
  lines.push("  let addSFSymbol: String?");
  lines.push("  let items: [RegistrySettingsItem]");
  lines.push("  func applies(to platform: String) -> Bool { platforms?.contains(platform) ?? true }");
  lines.push("  func footer(signedIn: Bool) -> String? { signedIn ? (footerSignedIn ?? footer) : footer }");
  lines.push("}");
  lines.push("");
  lines.push("/// One depth-1 or depth-2 Settings page (`registry/settings.json`).");
  lines.push("struct RegistrySettingsPage: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  let title: String");
  lines.push("  let iconId: String");
  lines.push("  let sfSymbol: String");
  lines.push("  let depth: Int");
  lines.push("  let platforms: [String]?");
  lines.push("  let featureId: String");
  lines.push("  let sections: [RegistrySettingsSection]");
  lines.push("  /// The page shows on `platform`: listed there and its capability ships (ADR 0015).");
  lines.push("  func applies(to platform: String) -> Bool { (platforms?.contains(platform) ?? true) && RegistryCapabilities.isAvailable(featureId, on: platform) }");
  lines.push("}");
  lines.push("");
  lines.push("/// Unified task-app settings keys, defaults, synced-key list, and taxonomy (`registry/settings.json`).");
  lines.push("enum RegistrySettings {");
  lines.push("  /// The help center. Help rows and menu items open it or a page below it.");
  lines.push(`  static let helpURL = URL(string: ${swiftStr(settings.helpURL)})!`);
  lines.push("  /// The public version history (changelog/updates/, rendered by septena.app).");
  lines.push(`  static let changelogURL = URL(string: ${swiftStr(settings.changelogURL)})!`);
  lines.push("  /// The community forum (GitHub Discussions). The About page links to it.");
  lines.push(`  static let communityURL = URL(string: ${swiftStr(settings.communityURL)})!`);
  lines.push("  /// The public source repository. The About page links to it.");
  lines.push(`  static let sourceURL = URL(string: ${swiftStr(settings.sourceURL)})!`);
  lines.push(`  static let syncedKeys: [String] = [${syncedKeys.map(swiftStr).join(", ")}]`);
  lines.push("  /// Storage keys the phone hands to its watch (keys whose `platforms` list");
  lines.push("  /// `watchos`). The watch draws with the phone's value, or the default.");
  const watchKeys = Object.values(settings.keys).filter((d) => d.storageKey && d.platforms.includes("watchos")).map((d) => d.storageKey);
  lines.push(`  static let watchStorageKeys: [String] = [${watchKeys.map(swiftStr).join(", ")}]`);
  lines.push("");
  lines.push("  enum StorageKey {");
  for (const [k, def] of Object.entries(settings.keys)) {
    if (def.storageKey) lines.push(`    static let ${k} = ${swiftStr(def.storageKey)}`);
  }
  lines.push("  }");
  lines.push("");
  lines.push("  /// Old storage keys: a value there moves to the current key once (`StoredKeyRenames`).");
  lines.push("  static let legacyStorageKeys: [(old: String, new: String)] = [");
  for (const def of Object.values(settings.keys)) {
    if (def.storageKey && def.legacyStorageKey) lines.push(`    (old: ${swiftStr(def.legacyStorageKey)}, new: ${swiftStr(def.storageKey)}),`);
  }
  lines.push("  ]");
  lines.push("");
  lines.push("  enum Defaults {");
  for (const [k, def] of Object.entries(settings.keys)) {
    if (def.type === "bool") lines.push(`    static let ${k}: Bool = ${def.default}`);
    else if (def.type === "int") lines.push(`    static let ${k}: Int = ${def.default}`);
    else if (def.type === "enum" && typeof def.default === "string") lines.push(`    static let ${k}: String = ${swiftStr(def.default)}`);
    else if (def.type === "string" && typeof def.default === "string") lines.push(`    static let ${k}: String = ${swiftStr(def.default)}`);
  }
  lines.push("  }");
  lines.push("");
  lines.push("  enum TabID {");
  for (const tab of settings.desktopTabs) {
    const camel = tab.id.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    lines.push(`    static let ${camel} = ${swiftStr(tab.id)}`);
  }
  lines.push("  }");
  lines.push("");
  lines.push("  enum PageID {");
  for (const page of settings.pages) {
    const camel = page.id.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    lines.push(`    static let ${camel} = ${swiftStr(page.id)}`);
  }
  lines.push("  }");
  lines.push("");
  lines.push("  static let optionsByKey: [String: [RegistrySettingsOption]] = [");
  for (const [k, def] of Object.entries(settings.keys)) {
    if (!def.options) continue;
    const opts = def.options
      .map((o) => `RegistrySettingsOption(value: ${swiftStr(o.value)}, title: ${L(o.title, o, "title")}${o.featureId ? `, featureId: ${swiftStr(o.featureId)}` : ""})`)
      .join(", ");
    lines.push(`    ${swiftStr(k)}: [${opts}],`);
  }
  lines.push("  ]");
  lines.push("");
  lines.push("  static let desktopTabs: [RegistrySettingsTab] = [");
  for (const tab of settings.desktopTabs) {
    lines.push(`    RegistrySettingsTab(id: ${swiftStr(tab.id)}, title: ${L(tab.title, tab, "title")}, iconId: ${swiftStr(tab.icon)}, sfSymbol: ${swiftStr(icons.icons[tab.icon].sfSymbol)}, group: ${swiftStr(tab.group)}, paletteSlot: ${optInt(tab.paletteSlot)}, featureId: ${swiftStr(tab.featureId)}),`);
  }
  lines.push("  ]");
  lines.push("");
  lines.push("  static let rootGroups: [RegistrySettingsGroup] = [");
  for (const grp of settings.rootGroups) {
    lines.push(`    RegistrySettingsGroup(id: ${swiftStr(grp.id)}, header: ${LOpt(grp.header, grp, "header")}, mobilePresentation: ${swiftStr(grp.mobilePresentation)}, items: [`);
    for (const item of grp.items) {
      lines.push(`      ${emitItem(item, null)},`);
    }
    lines.push("    ]),");
  }
  lines.push("  ]");
  lines.push("");
  lines.push("  static let pages: [RegistrySettingsPage] = [");
  for (const page of settings.pages) {
    lines.push(`    RegistrySettingsPage(id: ${swiftStr(page.id)}, title: ${L(page.title, page, "title")}, iconId: ${swiftStr(page.icon)}, sfSymbol: ${swiftStr(icons.icons[page.icon].sfSymbol)}, depth: ${page.depth}, platforms: ${optArr(page.platforms)}, featureId: ${swiftStr(page.featureId)}, sections: [`);
    for (const sec of page.sections) {
      lines.push(`      RegistrySettingsSection(id: ${swiftStr(sec.id)}, header: ${LOpt(sec.header, sec, "header")}, footer: ${LOpt(sec.footer, sec, "footer")}, footerSignedIn: ${LOpt(sec.footerSignedIn, sec, "footerSignedIn")}, platforms: ${optArr(sec.platforms)}, presentation: ${sec.presentation ? swiftStr(sec.presentation) : "nil"}, addLabel: ${LOpt(sec.addLabel, sec, "addLabel")}, addSFSymbol: ${sec.addIcon ? swiftStr(icons.icons[sec.addIcon].sfSymbol) : "nil"}, items: [`);
      for (const item of sec.items) {
        lines.push(`        ${emitItem(item, page)},`);
      }
      lines.push("      ]),");
    }
    lines.push("    ]),");
  }
  lines.push("  ]");
  lines.push("");
  lines.push("  static let pageById: [String: RegistrySettingsPage] = Dictionary(uniqueKeysWithValues: pages.map { ($0.id, $0) })");
  lines.push("  static let tabById: [String: RegistrySettingsTab] = Dictionary(uniqueKeysWithValues: desktopTabs.map { ($0.id, $0) })");
  lines.push("  private static let allItems: [RegistrySettingsItem] = rootGroups.flatMap(\\.items) + pages.flatMap { $0.sections.flatMap(\\.items) }");
  lines.push("  /// Item by `surface` id (custom surfaces and the account card link).");
  lines.push("  static let itemBySurface: [String: RegistrySettingsItem] = Dictionary(allItems.compactMap { i in i.surface.map { ($0, i) } }, uniquingKeysWith: { a, _ in a })");
  lines.push("  /// `setting` item by settings key.");
  lines.push("  static let itemByKey: [String: RegistrySettingsItem] = Dictionary(allItems.compactMap { i in i.kind == \"setting\" ? i.key.map { ($0, i) } : nil }, uniquingKeysWith: { a, _ in a })");
  lines.push("  /// Section `id` on page `page`.");
  lines.push("  static func section(_ id: String, page: String) -> RegistrySettingsSection? { pageById[page]?.sections.first { $0.id == id } }");
  lines.push("  /// Label of a surface item; the surface id when the registry has none.");
  lines.push("  static func label(surface: String) -> String { itemBySurface[surface]?.label ?? surface }");
  lines.push("  /// Label of a setting item; the key when the registry has none.");
  lines.push("  static func label(key: String) -> String { itemByKey[key]?.label ?? key }");
  for (const fn of settingsTemplates) lines.push(fn);
  // Plain surface copy (`copy` in settings.json). Templates (`{name}`) are
  // read by the runtime-JSON clients; Swift spells those with interpolation.
  lines.push("  /// Plain copy of a settings surface (`copy` in settings.json); the copy id when the registry has none.");
  lines.push("  static func copy(_ surface: String, _ id: String) -> String { copyTable[surface + \".\" + id] ?? id }");
  lines.push("  private static let copyTable: [String: String] = [");
  // A copy entry with `{count}` or another placeholder becomes a function
  // (`<owner><Id>(count:)`), the same way a templated item label does.
  const copyTemplates = [];
  for (const [owner, entries] of Object.entries(settings.copy ?? {})) {
    for (const e of entries) {
      if (L10N.placeholdersOf(e.label).length > 0) {
        // Only an entry with `"swiftFunction": true` is generated; the rest are read by the runtime-JSON clients.
        if (e.swiftFunction !== true) continue;
        const name = camel(owner) + e.id[0].toUpperCase() + e.id.slice(1);
        const t = L10N.swiftTemplate(BY_KEY, e.l10nKeys?.label ?? e.label);
        copyTemplates.push(`  static func ${name}(${t.params}) -> String { ${t.body} }`);
        continue;
      }
      lines.push(`    ${swiftStr(`${owner}.${e.id}`)}: ${L(e.label, e, "label")},`);
    }
  }
  lines.push("  ]");
  lines.push("  /// Copy entries with placeholders, as functions (a copy entry with `swiftFunction`: `export_formats.openExportSkippedOther` is `exportFormatsOpenExportSkippedOther(count:)`).");
  for (const fn of copyTemplates) lines.push(fn);
  // Item parts (`parts` on a customSurface item, e.g. `accent_color`: mode, texture, motion).
  const partLabels = [];
  const partDetails = [];
  for (const page of settings.pages) {
    for (const sec of page.sections) {
      for (const item of sec.items) {
        if (!item.surface || !Array.isArray(item.parts)) continue;
        for (const p of item.parts) {
          if (p.label) partLabels.push(`    ${swiftStr(`${item.surface}.${p.id}`)}: ${L(p.label, p, "label")},`);
          if (p.detail) partDetails.push(`    ${swiftStr(`${item.surface}.${p.id}`)}: ${L(p.detail, p, "detail")},`);
        }
      }
    }
  }
  if (partLabels.length) {
    lines.push("  /// Label of a customSurface part (`parts` in settings.json); the part id when none.");
    lines.push("  static func partLabel(_ surface: String, _ id: String) -> String { partLabelTable[surface + \".\" + id] ?? id }");
    lines.push("  private static let partLabelTable: [String: String] = [");
    lines.push(...partLabels);
    lines.push("  ]");
  }
  if (partDetails.length) {
    lines.push("  /// Detail of a customSurface part (`parts` in settings.json); empty when none.");
    lines.push("  static func partDetail(_ surface: String, _ id: String) -> String { partDetailTable[surface + \".\" + id] ?? \"\" }");
    lines.push("  private static let partDetailTable: [String: String] = [");
    lines.push(...partDetails);
    lines.push("  ]");
  }
  lines.push("}");
  lines.push("");
}
