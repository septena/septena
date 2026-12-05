import { assert, stringsOf } from "./lib/common.mjs";
import { BY_KEY, L, LOpt, swiftCaseDecl, swiftCaseRef, swiftOptStr, swiftStr } from "./lib/swift.mjs";
import * as L10N from "./l10n.mjs";

// ---- sign-in.json (ADR 0047, docs/SIGN_IN_SURFACES_SPEC.md §3) ----
export const SIGN_IN_FLOWS = new Set(["native", "web", "none"]);
export const SIGN_IN_KINDS = ["provider", "email", "device"];

export function validateSignIn(signIn, icons, caps, plans) {
  assert(signIn.version === 1, "sign-in.json: version must be 1");
  for (const [p, v] of stringsOf(signIn, "signIn")) assert(!/[–—]/.test(v), `sign-in.json: ${p} contains an em or en dash`);
  assert(Array.isArray(signIn.platforms) && signIn.platforms.length > 0, "sign-in.json: missing platforms");
  for (const p of signIn.platforms) assert(caps.platforms.includes(p), `sign-in.json: unknown platform "${p}"`);
  const ids = new Set();
  for (const m of signIn.methods) {
    assert(/^[a-z]+$/.test(m.id) && !ids.has(m.id), `sign-in.json: bad or duplicate method id "${m.id}"`);
    ids.add(m.id);
    assert(SIGN_IN_KINDS.includes(m.kind), `sign-in.json: method ${m.id} unknown kind "${m.kind}"`);
    assert(m.kind !== "provider" || (typeof m.name === "string" && m.name.length > 0), `sign-in.json: provider ${m.id} needs a name`);
    assert(typeof m.title === "string" && m.title.length > 0, `sign-in.json: method ${m.id} needs a title`);
    assert(m.icon in icons.icons, `sign-in.json: method ${m.id} icon "${m.icon}" is not in icons.json`);
    // Every provider row draws the provider's own mark (icons.json `signInMarks`).
    assert(m.kind !== "provider" || m.icon in icons.signInMarks.marks, `sign-in.json: provider ${m.id} icon "${m.icon}" has no icons.json signInMarks entry`);
    assert(typeof m.createsAccount === "boolean", `sign-in.json: method ${m.id} createsAccount must be a boolean`);
    // ADR 0047: device approval needs a signed-in device; every other method creates an account.
    assert(m.createsAccount === (m.kind !== "device"), `sign-in.json: method ${m.id} createsAccount must be ${m.kind !== "device"}`);
    assert(m.featureId in caps.capabilities, `sign-in.json: method ${m.id} unknown featureId "${m.featureId}"`);
    assert(JSON.stringify(Object.keys(m.flows ?? {}).sort()) === JSON.stringify([...signIn.platforms].sort()), `sign-in.json: method ${m.id} needs a flow for exactly ${signIn.platforms.join(", ")}`);
    for (const [p, f] of Object.entries(m.flows)) {
      assert(SIGN_IN_FLOWS.has(f), `sign-in.json: method ${m.id} flow on ${p} must be native, web or none`);
      assert(f !== "none" || (typeof m.notes === "string" && m.notes.length > 0), `sign-in.json: method ${m.id} is none on ${p}; say why in notes`);
    }
  }
  const byId = Object.fromEntries(signIn.methods.map((m) => [m.id, m]));
  assert(JSON.stringify(Object.keys(signIn.order ?? {}).sort()) === JSON.stringify([...signIn.platforms].sort()), `sign-in.json: order needs exactly ${signIn.platforms.join(", ")}`);
  for (const [p, list] of Object.entries(signIn.order)) {
    const want = signIn.methods.filter((m) => m.flows[p] !== "none").map((m) => m.id).sort();
    assert(new Set(list).size === list.length && JSON.stringify([...list].sort()) === JSON.stringify(want), `sign-in.json: order.${p} must list exactly the methods that are not none on ${p} (${want.join(", ")})`);
    // Providers, then email, then device approval; the platform's native provider first.
    const ranks = list.map((id) => SIGN_IN_KINDS.indexOf(byId[id].kind));
    assert(ranks.every((r, i) => i === 0 || ranks[i - 1] <= r), `sign-in.json: order.${p} must list providers, then email, then device`);
    const native = list.filter((id) => byId[id].kind === "provider" && byId[id].flows[p] === "native");
    assert(native.length <= 1, `sign-in.json: order.${p} has more than one native provider`);
    assert(native.length === 0 || list[0] === native[0], `sign-in.json: order.${p} must start with its native provider "${native[0]}"`);
  }
  assert(signIn.copy.terms.includes("{terms}") && signIn.copy.terms.includes("{privacy}"), "sign-in.json: copy.terms needs {terms} and {privacy}");
  assert(signIn.email.codeSent.includes("{email}"), "sign-in.json: email.codeSent needs {email}");
  assert(signIn.existingAccount.detail.includes("{email}") && signIn.existingAccount.detail.includes("{provider}"), "sign-in.json: existingAccount.detail needs {email} and {provider}");
  assert(signIn.existingAccount.manualDetail.includes("{email}") && signIn.existingAccount.manualDetail.includes("{provider}"), "sign-in.json: existingAccount.manualDetail needs {email} and {provider}");
  assert(signIn.manage?.addProvider?.includes("{provider}"), "sign-in.json: manage.addProvider needs {provider}");
  assert(signIn.errors.wrongCode?.other?.includes("{count}"), "sign-in.json: errors.wrongCode must be a plural with {count}");
  assert(plans.legal?.terms && plans.legal?.privacy, "sign-in.json: the Terms and Privacy URLs come from plans.json legal");
  const st = signIn.stage;
  assert(st && typeof st.headline === "string" && typeof st.getApps === "string", "sign-in.json: stage needs headline and getApps");
  assert(/^https:\/\/septena\.app\//.test(st.getAppsURL ?? ""), "sign-in.json: stage.getAppsURL must be a septena.app URL");
}


export function swiftSignIn(lines, bundle, ctx) {
  const { icons, plans } = bundle;
  // 11. Sign-in methods and the sign-in screen (sign-in.json, ADR 0047).
  const SI = bundle.signIn;
  const swiftBlock = (block, indent = "    ") => {
    for (const [k, v] of Object.entries(block)) {
      if (k === "l10nKeys") continue;
      const isPl = typeof v === "object";
      if (isPl || /\{[a-zA-Z]/.test(v)) {
        const t = L10N.swiftTemplate(BY_KEY, block.l10nKeys?.[k] ?? (isPl ? v.other : v));
        lines.push(`${indent}static func ${k}(${t.params}) -> String { ${t.body} }`);
      } else {
        lines.push(`${indent}static var ${k}: String { ${L(v, block, k)} }`);
      }
    }
  };
  lines.push("/// How a platform offers a sign-in method (`registry/sign-in.json`).");
  lines.push("enum RegistrySignInFlow: String, Sendable {");
  lines.push("  /// The platform's own flow. For email and device, the client draws the form.");
  lines.push("  case native");
  lines.push("  /// A redirect through api.septena.app in the system browser sheet.");
  lines.push("  case web");
  lines.push("  /// The platform cannot offer the method.");
  lines.push('  case unavailable = "none"');
  lines.push("}");
  lines.push("");
  lines.push("enum RegistrySignInMethodId: String, Sendable, CaseIterable {");
  for (const m of SI.methods) lines.push(`  case ${swiftCaseDecl(m.id)} = ${swiftStr(m.id)}`);
  lines.push("}");
  lines.push("");
  lines.push("struct RegistrySignInMethod: Sendable, Hashable, Identifiable {");
  lines.push("  let id: RegistrySignInMethodId");
  lines.push("  /// `provider`, `email` or `device`.");
  lines.push("  let kind: String");
  lines.push("  /// The provider's name for copy (`{provider}`); nil for email and device.");
  lines.push("  let name: String?");
  lines.push("  let title: String");
  lines.push("  /// Registry icon id (icons.json).");
  lines.push("  let icon: String");
  lines.push("  /// False only for device approval: it needs an account that exists.");
  lines.push("  let createsAccount: Bool");
  lines.push("  let featureId: String");
  lines.push("  /// Flow by platform id (`ios`, `ipados`, `macos`, ...).");
  lines.push("  let flows: [String: RegistrySignInFlow]");
  lines.push("}");
  lines.push("");
  lines.push("/// The sign-in screen (`registry/sign-in.json`, ADR 0047). It is also the");
  lines.push("/// create-account screen. The backend's GET /v1/auth/methods says which");
  lines.push("/// methods are on; hide the others.");
  lines.push("enum RegistrySignIn {");
  lines.push("  static var methods: [RegistrySignInMethod] { [");
  for (const m of SI.methods) {
    const flows = SI.platforms.map((p) => `${swiftStr(p)}: .${m.flows[p] === "none" ? "unavailable" : m.flows[p]}`).join(", ");
    lines.push(`    RegistrySignInMethod(id: ${swiftCaseRef(m.id)}, kind: ${swiftStr(m.kind)}, name: ${swiftOptStr(m.name)}, title: ${L(m.title, m, "title")}, icon: ${swiftStr(m.icon)}, createsAccount: ${m.createsAccount}, featureId: ${swiftStr(m.featureId)}, flows: [${flows}]),`);
  }
  lines.push("  ] }");
  lines.push("  /// Method order by platform id: the platform's provider, the other providers, email, device.");
  lines.push("  static let order: [String: [RegistrySignInMethodId]] = [");
  for (const p of SI.platforms) lines.push(`    ${swiftStr(p)}: [${SI.order[p].map(swiftCaseRef).join(", ")}],`);
  lines.push("  ]");
  lines.push("  static func method(_ id: RegistrySignInMethodId) -> RegistrySignInMethod? { methods.first { $0.id == id } }");
  lines.push("  /// The methods `platform` offers, in screen order.");
  lines.push("  static func methods(on platform: String) -> [RegistrySignInMethod] {");
  lines.push("    let all = methods");
  lines.push("    return (order[platform] ?? []).compactMap { id in all.first { $0.id == id } }");
  lines.push("  }");
  lines.push("  /// The Terms line's links (plans.json `legal`).");
  lines.push("  static var termsURL: URL { RegistryPlans.termsURL }");
  lines.push("  static var privacyURL: URL { RegistryPlans.privacyURL }");
  lines.push("");
  for (const [name, block] of [["Copy", SI.copy], ["Email", SI.email], ["Errors", SI.errors], ["ExistingAccount", SI.existingAccount], ["Manage", SI.manage]]) {
    lines.push(`  enum ${name} {`);
    swiftBlock(block);
    lines.push("  }");
  }
  lines.push("}");
  lines.push("");

  lines.push("/// One app Septena imports from, or plans to (`registry/import-sources.json`).");
  lines.push("struct RegistryImportSource: Sendable, Hashable {");
  lines.push("  let id: String");
  lines.push("  let name: String");
  lines.push("  let status: String");
  lines.push("  let input: String");
  lines.push("  let issue: Int");
  lines.push("  let detail: String?");
  lines.push("}");
  lines.push("");
  lines.push("enum RegistryImportSources {");
  lines.push("  static var all: [RegistryImportSource] { [");
  for (const s of bundle.importSources.sources) lines.push(`    RegistryImportSource(id: ${swiftStr(s.id)}, name: ${swiftStr(s.name)}, status: ${swiftStr(s.status)}, input: ${swiftStr(s.input)}, issue: ${s.issue}, detail: ${LOpt(s.detail, s, "detail")}),`);
  lines.push("  ] }");
  lines.push("}");
  lines.push("");

  lines.push("/// One concept of the open task model with its home in each standard (`registry/interop.json`, ADR 0081).");
  lines.push("struct RegistryInteropField: Sendable, Hashable {");
  lines.push("  let id: String");
  lines.push("  let septena: [String]");
  lines.push("  let jscalendar: String?");
  lines.push("  let vtodoProperty: String?");
  lines.push("  let todotxt: String?");
  lines.push("  let extensionName: String?");
  lines.push("}");
  lines.push("");
  lines.push("enum RegistryInterop {");
  lines.push(`  static let jscalendarPrefix = ${swiftStr(bundle.interop.standards.jscalendar.extensionPrefix)}`);
  lines.push(`  static let vtodoPrefix = ${swiftStr(bundle.interop.standards.vtodo.extensionPrefix)}`);
  lines.push(`  static let ruleIds: [String] = [${bundle.interop.rules.map((r) => swiftStr(r.id)).join(", ")}]`);
  lines.push("  static var fields: [RegistryInteropField] { [");
  for (const f of bundle.interop.fields) lines.push(`    RegistryInteropField(id: ${swiftStr(f.id)}, septena: [${f.septena.map(swiftStr).join(", ")}], jscalendar: ${swiftOptStr(f.jscalendar)}, vtodoProperty: ${swiftOptStr(f.vtodo)}, todotxt: ${swiftOptStr(f.todotxt)}, extensionName: ${swiftOptStr(f.extension)}),`);
  lines.push("  ] }");
  lines.push("}");
  lines.push("");
}
