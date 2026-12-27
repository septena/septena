import { assert } from "./lib/common.mjs";
import { swiftStr } from "./lib/swift.mjs";
import { signInMarkAsset } from "./emit/assets.mjs";

export function validateIcons(icons) {
  assert(icons.version === 1, "icons.json: version must be 1");
  assert(icons.icons && typeof icons.icons === "object", "icons.json: missing icons");
  for (const [id, map] of Object.entries(icons.icons)) {
    for (const family of ["sfSymbol", "material", "lucide"]) {
      assert(typeof map[family] === "string" && map[family].length > 0, `icons.json: ${id}.${family} must be non-empty string`);
    }
    // The filled variant a control shows while it is on (DesignSpec: a toggle
    // that is on shows its filled symbol).
    if (map.sfSymbolOn !== undefined) {
      assert(typeof map.sfSymbolOn === "string" && map.sfSymbolOn.length > 0, `icons.json: ${id}.sfSymbolOn must be non-empty string`);
    }
  }
  // Agent & device logos: one even-odd path on a 24 by 24 grid per client,
  // matched by a term inside the client name; no match draws `fallback`.
  const validateLogoSet = (set, label) => {
    assert(set && typeof set === "object", `icons.json: missing ${label}`);
    assert(Array.isArray(set.logos) && set.logos.length > 0, `icons.json: ${label}.logos must be a non-empty array`);
    assert(set.fallback && set.fallback.match === undefined, `icons.json: ${label}.fallback is a logo with no match terms`);
    const logoIds = new Set();
    for (const logo of [...set.logos, { ...set.fallback, match: ["fallback"] }]) {
      assert(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(logo.id ?? ""), `icons.json: ${label} id "${logo.id}" must be kebab-case`);
      assert(!logoIds.has(logo.id), `icons.json: duplicate ${label} id "${logo.id}"`);
      logoIds.add(logo.id);
      assert(typeof logo.name === "string" && logo.name.length > 0, `icons.json: ${label} ${logo.id} needs a name`);
      assert(Array.isArray(logo.match) && logo.match.length > 0 && logo.match.every((m) => typeof m === "string" && m.length > 0 && m === m.toLowerCase()), `icons.json: ${label} ${logo.id} match terms must be non-empty lowercase strings`);
      assert(typeof logo.path === "string" && /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]+$/.test(logo.path) && /^[Mm]/.test(logo.path), `icons.json: ${label} ${logo.id} path must be SVG path data`);
      // Minified arc flags ("0 01-4.45") are legal SVG, but Apple's asset
      // renderer misreads some of them and draws a broken mark.
      const spacedArcs = [...logo.path.matchAll(/[Aa]([^A-Za-z]*)/g)].every(([, args]) => {
        const n = args.trim().split(/[\s,]+/);
        return n.length % 7 === 0 && n.every((v, i) => (i % 7 === 3 || i % 7 === 4 ? /^[01]$/ : /^-?(\d+\.?\d*|\.\d+)$/).test(v));
      });
      assert(spacedArcs, `icons.json: ${label} ${logo.id} arcs must have every number and flag apart ("a1 1 0 0 1 2 3")`);
    }
  };
  validateLogoSet(icons.agentLogos, "agentLogos");
  validateLogoSet(icons.deviceLogos, "deviceLogos");
  // Sign-in provider marks: layers on a 24 by 24 grid, keyed by icon token.
  // `ink` is the row's text color; any other fill is the owner's fixed color.
  assert(icons.signInMarks?.marks && typeof icons.signInMarks.marks === "object", "icons.json: missing signInMarks.marks");
  for (const [token, mark] of Object.entries(icons.signInMarks.marks)) {
    assert(token in icons.icons, `icons.json: signInMarks "${token}" is not an icon token`);
    assert(/^auth\.[a-z]+$/.test(token), `icons.json: signInMarks "${token}" must be an auth.* token`);
    assert(typeof mark.name === "string" && mark.name.length > 0, `icons.json: signInMarks ${token} needs a name`);
    assert(Array.isArray(mark.layers) && mark.layers.length > 0, `icons.json: signInMarks ${token} needs layers`);
    for (const layer of mark.layers) {
      assert(layer.fill === "ink" || /^#[0-9A-F]{6}$/.test(layer.fill ?? ""), `icons.json: signInMarks ${token} fill must be "ink" or #RRGGBB (upper case)`);
      // No arcs: the Apple asset and Compose path parsers draw them, but one grammar keeps every platform the same.
      assert(typeof layer.path === "string" && /^[MmLlHhVvCcSsQqTtZz0-9.,\s-]+$/.test(layer.path) && /^[Mm]/.test(layer.path), `icons.json: signInMarks ${token} path must be SVG path data without arcs`);
    }
  }
}


export function swiftIcons(lines, bundle, ctx) {
  const { icons } = bundle;
  // 3. Semantic Icons
  lines.push("/// Semantic icon ID → SF Symbol lookup (`registry/icons.json`).");
  lines.push("enum RegistryIcons {");
  lines.push("  static let sfSymbols: [String: String] = [");
  for (const [id, map] of Object.entries(icons.icons)) {
    lines.push(`    ${swiftStr(id)}: ${swiftStr(map.sfSymbol)},`);
  }
  lines.push("  ]");
  lines.push("");
  lines.push("  static func sfSymbol(for id: String) -> String {");
  lines.push('    sfSymbols[id] ?? "circle"');
  lines.push("  }");
  lines.push("");
  lines.push("  /// Filled variants (`icons.json` `sfSymbolOn`) a control shows while it is on.");
  lines.push("  static let sfSymbolsOn: [String: String] = [");
  for (const [id, map] of Object.entries(icons.icons)) {
    if (map.sfSymbolOn !== undefined) lines.push(`    ${swiftStr(id)}: ${swiftStr(map.sfSymbolOn)},`);
  }
  lines.push("  ]");
  lines.push("");
  lines.push("  /// The symbol for `id` in a control's state: its filled variant while on,");
  lines.push("  /// when the icon declares one. Every on/off control reads its icon here.");
  lines.push("  static func sfSymbol(for id: String, on: Bool) -> String {");
  lines.push("    on ? (sfSymbolsOn[id] ?? sfSymbol(for: id)) : sfSymbol(for: id)");
  lines.push("  }");
  lines.push("}");
  lines.push("");
  lines.push("/// A connected agent's mark (`icons.json` `agentLogos`). The vector is the");
  lines.push("/// template image `asset` in Septena/App/Assets.xcassets, generated with this file.");
  lines.push("struct RegistryAgentLogo: Sendable, Hashable {");
  lines.push("  let id: String");
  lines.push("  let name: String");
  lines.push("  let match: [String]");
  lines.push("  var asset: String { \"AgentLogos/\\(id)\" }");
  lines.push("}");
  lines.push("");
  lines.push("enum RegistryAgentLogos {");
  lines.push("  static let logos: [RegistryAgentLogo] = [");
  for (const logo of icons.agentLogos.logos) {
    lines.push(`    RegistryAgentLogo(id: ${swiftStr(logo.id)}, name: ${swiftStr(logo.name)}, match: [${logo.match.map(swiftStr).join(", ")}]),`);
  }
  lines.push("  ]");
  const fb = icons.agentLogos.fallback;
  lines.push("  /// The mark for a client no logo matches: the letters AI in a rounded square.");
  lines.push(`  static let fallback = RegistryAgentLogo(id: ${swiftStr(fb.id)}, name: ${swiftStr(fb.name)}, match: [])`);
  lines.push("  /// The first logo with a match term inside the client name, else `fallback`.");
  lines.push("  static func mark(forClient clientName: String) -> RegistryAgentLogo {");
  lines.push("    let name = clientName.lowercased()");
  lines.push("    return logos.first { logo in logo.match.contains { name.contains($0) } } ?? fallback");
  lines.push("  }");
  lines.push("  /// The logo with this id (a connect choice's `logo`), else `fallback`.");
  lines.push("  static func mark(id: String?) -> RegistryAgentLogo {");
  lines.push("    logos.first { $0.id == id } ?? fallback");
  lines.push("  }");
  lines.push("}");
  lines.push("");
  lines.push("/// A signed-in device's mark (`icons.json` `deviceLogos`). The vector is the");
  lines.push("/// template image `asset` in Septena/App/Assets.xcassets, generated with this file.");
  lines.push("struct RegistryDeviceLogo: Sendable, Hashable {");
  lines.push("  let id: String");
  lines.push("  let name: String");
  lines.push("  let match: [String]");
  lines.push("  var asset: String { \"DeviceLogos/\\(id)\" }");
  lines.push("}");
  lines.push("");
  lines.push("enum RegistryDeviceLogos {");
  lines.push("  static let logos: [RegistryDeviceLogo] = [");
  for (const logo of icons.deviceLogos.logos) {
    lines.push(`    RegistryDeviceLogo(id: ${swiftStr(logo.id)}, name: ${swiftStr(logo.name)}, match: [${logo.match.map(swiftStr).join(", ")}]),`);
  }
  lines.push("  ]");
  const dfb = icons.deviceLogos.fallback;
  lines.push("  /// The mark for a device client no logo matches: a generic display outline.");
  lines.push(`  static let fallback = RegistryDeviceLogo(id: ${swiftStr(dfb.id)}, name: ${swiftStr(dfb.name)}, match: [])`);
  lines.push("  /// The first logo with a match term inside the device's client name, else `fallback`.");
  lines.push("  static func mark(forClient clientName: String?) -> RegistryDeviceLogo {");
  lines.push("    let name = (clientName ?? \"\").lowercased()");
  lines.push("    return logos.first { logo in logo.match.contains { name.contains($0) } } ?? fallback");
  lines.push("  }");
  lines.push("}");
  lines.push("");
  lines.push("/// A sign-in provider's own mark (`icons.json` `signInMarks`), keyed by icon token.");
  lines.push("/// The vector is the image `asset` in Septena/App/Assets.xcassets, generated with this");
  lines.push("/// file: a template image when every layer is `ink`, else the original colors.");
  lines.push("struct RegistrySignInMark: Sendable, Hashable {");
  lines.push("  let token: String");
  lines.push("  let name: String");
  lines.push("  let asset: String");
  lines.push("  /// True when the mark draws in the text color (every layer is `ink`).");
  lines.push("  let isTemplate: Bool");
  lines.push("}");
  lines.push("");
  lines.push("enum RegistrySignInMarks {");
  lines.push("  static let marks: [String: RegistrySignInMark] = [");
  for (const [token, mark] of Object.entries(icons.signInMarks.marks)) {
    lines.push(`    ${swiftStr(token)}: RegistrySignInMark(token: ${swiftStr(token)}, name: ${swiftStr(mark.name)}, asset: ${swiftStr(signInMarkAsset(token))}, isTemplate: ${mark.layers.every((l) => l.fill === "ink")}),`);
  }
  lines.push("  ]");
  lines.push("  /// The mark for an icon token such as `auth.google`, or nil when it has none.");
  lines.push("  static func mark(for token: String) -> RegistrySignInMark? { marks[token] }");
  lines.push("}");
  lines.push("");
}
