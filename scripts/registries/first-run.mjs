import { assert } from "./lib/common.mjs";
import { L, LOpt, swiftCaseRef, swiftOptStr, swiftStr } from "./lib/swift.mjs";

// First run (ADR 0015): the steps, copy and button actions every client
// renders. `kind` picks the view; `action` is the only behavior a button may
// name, so a client implements a closed set and the registry stays data.
// `createAccount` and `account` are the two ways in from the welcome (new
// account, existing account); `beta` thanks an invited tester after sign-in;
// `devices` points a new account at `getUrl` (QR on a large screen, the link
// on a phone, ADR 0076).
export const FIRST_RUN_KINDS = new Set(["intro", "createAccount", "account", "beta", "choices", "connectAgent", "devices", "finish"]);
// `createAccount` and `showSignIn` open the two account steps from the
// welcome; `importTasks` opens the client's import picker (#814).
export const FIRST_RUN_ACTIONS = new Set(["next", "finish", "signIn", "createAccount", "showSignIn", "importTasks", "importThings", "importReminders", "copySetupPrompt", "openClaudeDirectory", "copyConnectorUrl", "copy", "startLocal"]);
// `betaMember`: the account is in the beta, by code or open (`GET /v1/beta`, ADR 0078).
export const FIRST_RUN_CONDITIONS = new Set(["signedIn", "betaMember"]);

export function validateFirstRun(surfaces, icons, caps, settings) {
  const fr = surfaces.firstRun;
  assert(fr && Array.isArray(fr.steps) && fr.steps.length > 0, "surfaces.json: firstRun.steps missing");
  assert(fr.featureId in caps.capabilities, `surfaces.json: firstRun unknown featureId "${fr.featureId}"`);
  const done = settings.keys[fr.completionSetting];
  assert(done && done.scope === "synced", `surfaces.json: firstRun.completionSetting "${fr.completionSetting}" must be a synced settings key`);
  assert(typeof fr.connectorUrl === "string" && fr.connectorUrl.startsWith("https://"), "surfaces.json: firstRun.connectorUrl must be an https URL");
  assert(typeof fr.claudeDirectoryUrl === "string" && fr.claudeDirectoryUrl.startsWith("https://"), "surfaces.json: firstRun.claudeDirectoryUrl must be an https URL");
  assert(typeof fr.prompts?.setup === "string" && typeof fr.prompts?.first === "string", "surfaces.json: firstRun.prompts needs setup and first");
  // The one link to every app (ADR 0076): the devices step and the starter
  // devices task both point at it.
  assert(typeof fr.getUrl === "string" && fr.getUrl.startsWith("https://"), "surfaces.json: firstRun.getUrl must be an https URL");
  const getLink = fr.getUrl.replace(/^https:\/\//, "");
  const devicesTask = (fr.starterProject?.tasks ?? []).find((t) => t.key === "devices");
  assert(!devicesTask || (devicesTask.detail ?? "").includes(getLink), `surfaces.json: firstRun.starterProject.devices detail must name ${getLink} (firstRun.getUrl)`);
  for (const st of fr.steps.filter((x) => x.kind === "devices")) {
    assert(typeof st.qr?.detail === "string" && st.qr.detail.length > 0, `surfaces.json: firstRun ${st.id} needs qr.detail`);
  }
  // While Septena is not live in the Claude directory, the Claude choice
  // copies the connector URL instead of opening a listing that does not exist.
  assert(typeof fr.connectAgent?.claudeListed === "boolean", "surfaces.json: firstRun.connectAgent.claudeListed must be true or false");
  const claudeChoice = fr.steps.flatMap((x) => x.choices ?? []).find((c) => c.id === "claude");
  if (claudeChoice) {
    const opens = claudeChoice.action === "openClaudeDirectory";
    assert(opens === fr.connectAgent.claudeListed, `surfaces.json: firstRun claude choice must ${fr.connectAgent.claudeListed ? "use openClaudeDirectory" : "copy the connector URL (copyConnectorUrl)"} while firstRun.connectAgent.claudeListed is ${fr.connectAgent.claudeListed}`);
  }
  // The agents whose own directory lists Septena (#1259). Settings, Agents
  // shows a button for each listed one; the claude entry follows claudeListed.
  const dirs = fr.connectAgent.directories;
  assert(Array.isArray(dirs) && dirs.length > 0, "surfaces.json: firstRun.connectAgent.directories missing");
  const dirIds = new Set();
  const logoIds = new Set((icons.agentLogos?.logos ?? []).map((l) => l.id));
  for (const d of dirs) {
    assert(typeof d.id === "string" && !dirIds.has(d.id), `surfaces.json: firstRun.connectAgent.directories id "${d.id}" missing or repeated`);
    dirIds.add(d.id);
    assert(typeof d.name === "string" && d.name.length > 0, `surfaces.json: directories.${d.id} needs a name`);
    assert(logoIds.has(d.logo), `surfaces.json: directories.${d.id} logo "${d.logo}" is not in icons.json agentLogos`);
    assert(typeof d.listed === "boolean", `surfaces.json: directories.${d.id} listed must be true or false`);
    assert(d.listed ? typeof d.url === "string" && d.url.startsWith("https://") : d.url === null, `surfaces.json: directories.${d.id} needs an https url when listed and null when not`);
  }
  const claudeDir = dirs.find((d) => d.id === "claude");
  assert(claudeDir && claudeDir.listed === fr.connectAgent.claudeListed && (!claudeDir.listed || claudeDir.url === fr.claudeDirectoryUrl), "surfaces.json: directories.claude must match claudeListed and claudeDirectoryUrl");
  assert(typeof fr.firstSaveCue === "string" && fr.firstSaveCue.length > 0, "surfaces.json: firstRun.firstSaveCue missing");
  assert(typeof fr.todayCue === "string" && fr.todayCue.length > 0, "surfaces.json: firstRun.todayCue missing (#1260)");
  // The starter project a new account gets (#812): real, deletable rows.
  const sp = fr.starterProject;
  assert(sp && typeof sp.title === "string" && sp.title.length > 0, "surfaces.json: firstRun.starterProject.title missing");
  assert(Array.isArray(sp.tasks) && sp.tasks.length > 0, "surfaces.json: firstRun.starterProject.tasks missing");
  const spKeys = new Set();
  for (const t of sp.tasks) {
    assert(typeof t.key === "string" && !spKeys.has(t.key), `surfaces.json: firstRun.starterProject task key "${t.key}" missing or repeated`);
    spKeys.add(t.key);
    assert(typeof t.title === "string" && t.title.length > 0, `surfaces.json: firstRun.starterProject.${t.key} missing title`);
    if (t.discuss !== undefined) {
      assert(typeof t.discuss.body === "string" && (t.discuss.options ?? []).length >= 2, `surfaces.json: firstRun.starterProject.${t.key}.discuss needs a body and two options`);
    }
  }
  const getStarted = surfaces.notices.items.find((n) => n.id === "getStarted");
  const stepIds = new Set((getStarted?.steps ?? []).map((st) => st.id));
  const platforms = new Set(caps.platforms);
  const ids = new Set();
  const checkButton = (ctx, b) => {
    if (b === undefined) return;
    assert(typeof b.title === "string" && b.title.length > 0, `surfaces.json: firstRun ${ctx} button missing title`);
    assert(FIRST_RUN_ACTIONS.has(b.action), `surfaces.json: firstRun ${ctx} unknown action "${b.action}"`);
    // A link may name the platforms that run its action (ADR 0077: `startLocal` ships on web first).
    for (const p of b.platforms ?? []) assert(platforms.has(p), `surfaces.json: firstRun ${ctx} unknown platform "${p}"`);
  };
  for (const st of fr.steps) {
    assert(!ids.has(st.id), `surfaces.json: firstRun duplicate step "${st.id}"`);
    ids.add(st.id);
    assert(FIRST_RUN_KINDS.has(st.kind), `surfaces.json: firstRun ${st.id} unknown kind "${st.kind}"`);
    assert(st.icon in icons.icons, `surfaces.json: firstRun ${st.id} unknown icon "${st.icon}"`);
    assert(typeof st.title === "string" && st.title.length > 0, `surfaces.json: firstRun ${st.id} missing title`);
    // `platforms` limits a step to those platforms (absent: every platform);
    // `featureId` skips it where that capability does not ship (ADR 0015).
    for (const p of st.platforms ?? []) assert(platforms.has(p), `surfaces.json: firstRun ${st.id} unknown platform "${p}"`);
    if (st.featureId !== undefined) assert(st.featureId in caps.capabilities, `surfaces.json: firstRun ${st.id} unknown featureId "${st.featureId}"`);
    for (const c of [st.skipWhen, st.requires]) {
      if (c !== undefined) assert(FIRST_RUN_CONDITIONS.has(c), `surfaces.json: firstRun ${st.id} unknown condition "${c}"`);
    }
    if (st.completesGetStartedStep !== undefined) {
      assert(stepIds.has(st.completesGetStartedStep), `surfaces.json: firstRun ${st.id} unknown Get started step "${st.completesGetStartedStep}"`);
    }
    for (const pt of st.points ?? []) assert(pt.icon in icons.icons, `surfaces.json: firstRun ${st.id} point unknown icon "${pt.icon}"`);
    // `platforms` on a point limits it to those platforms (absent: every platform). The beta step's
    // checklist point says "Settings ▸ Beta" only where the Beta page ships (web first, ADR 0079,
    // #1276–#1278); the other platforms keep the seeded-project point until theirs ships.
    for (const pt of st.points ?? []) for (const p of pt.platforms ?? []) assert(platforms.has(p), `surfaces.json: firstRun ${st.id} point unknown platform "${p}"`);
    for (const ch of st.choices ?? []) {
      assert(ch.icon in icons.icons, `surfaces.json: firstRun ${st.id}.${ch.id} unknown icon "${ch.icon}"`);
      assert(FIRST_RUN_ACTIONS.has(ch.action), `surfaces.json: firstRun ${st.id}.${ch.id} unknown action "${ch.action}"`);
      for (const p of ch.platforms ?? []) assert(platforms.has(p), `surfaces.json: firstRun ${st.id}.${ch.id} unknown platform "${p}"`);
    }
    checkButton(`${st.id}.primary`, st.primary);
    checkButton(`${st.id}.secondary`, st.secondary);
    checkButton(`${st.id}.afterDone`, st.afterDone);
    // `links`: quiet text buttons under the primary one (Arrival's Sign in
    // and Import). `hints`: one line limited to some platforms.
    (st.links ?? []).forEach((b, i) => checkButton(`${st.id}.links[${i}]`, b));
    for (const h of st.hints ?? []) {
      assert(typeof h.detail === "string" && h.detail.length > 0, `surfaces.json: firstRun ${st.id} hint missing detail`);
      for (const p of h.platforms ?? []) assert(platforms.has(p), `surfaces.json: firstRun ${st.id} hint unknown platform "${p}"`);
    }
    if (st.kind === "choices" || st.kind === "connectAgent") assert((st.choices ?? []).length > 0, `surfaces.json: firstRun ${st.id} needs choices`);
    for (const ch of st.choices ?? []) assert((ch.action === "copy") === (typeof ch.value === "string" && ch.value.length > 0), `surfaces.json: firstRun ${st.id}.${ch.id}: "value" goes with the copy action, and only with it`);
  }
  assert(fr.steps[fr.steps.length - 1].kind === "finish", "surfaces.json: firstRun last step must be kind finish");
}


export function swiftFirstRun(lines, bundle, ctx) {
  const { surfaces } = bundle;
  const { emitIdEnum } = ctx;
  // 8b. First run (surfaces.json `firstRun`)
  const fr = surfaces.firstRun;
  emitIdEnum("RegistryFirstRunStepID", "Canonical first-run step IDs (`registry/surfaces.json` `firstRun.steps`).", fr.steps.map((s) => s.id));
  emitIdEnum("RegistryFirstRunActionID", "Canonical first-run button action IDs (`registry/surfaces.json` `firstRun.steps`).", [...FIRST_RUN_ACTIONS]);
  const frButton = (b) => (b === undefined ? "nil" : `RegistryFirstRunButton(title: ${L(b.title, b, "title")}, action: ${swiftCaseRef(b.action)})`);
  lines.push("/// One button in the first run. `action` is one of a closed set the client implements.");
  lines.push("struct RegistryFirstRunButton: Sendable, Hashable {");
  lines.push("  let title: String");
  lines.push("  let action: RegistryFirstRunActionID");
  lines.push("}");
  lines.push("");
  lines.push("struct RegistryFirstRunPoint: Sendable, Hashable {");
  lines.push("  let icon: String");
  lines.push("  let title: String");
  lines.push("  let detail: String");
  lines.push("}");
  lines.push("");
  lines.push("/// One line a step shows only on `platforms` (empty: every platform).");
  lines.push("struct RegistryFirstRunHint: Sendable, Hashable {");
  lines.push("  let text: String");
  lines.push("  let platforms: [String]");
  lines.push("}");
  lines.push("");
  lines.push("struct RegistryFirstRunChoice: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  let icon: String");
  lines.push("  let title: String");
  lines.push("  let detail: String");
  lines.push("  let action: RegistryFirstRunActionID");
  lines.push("  /// The text the `copy` action puts on the pasteboard.");
  lines.push("  let value: String?");
  lines.push("  let platforms: [String]");
  lines.push("}");
  lines.push("");
  lines.push("/// One first-run step (`registry/surfaces.json` `firstRun.steps`). `kind` picks the view.");
  lines.push("struct RegistryFirstRunStep: Sendable, Hashable, Identifiable {");
  lines.push("  let id: RegistryFirstRunStepID");
  lines.push("  let kind: String");
  lines.push("  let icon: String");
  lines.push("  let title: String");
  lines.push("  let body: String");
  lines.push("  let footnote: String?");
  lines.push("  let returningTitle: String?");
  lines.push("  let returningBody: String?");
  lines.push("  let skipWhen: String?");
  lines.push("  let requires: String?");
  lines.push("  let completesGetStartedStep: String?");
  lines.push("  /// The platforms this step shows on; empty means every platform.");
  lines.push("  let platforms: [String]");
  lines.push("  /// The step shows only where this capability ships (`RegistryCapabilities.isAvailable`).");
  lines.push("  let featureId: String?");
  lines.push("  let points: [RegistryFirstRunPoint]");
  lines.push("  let choices: [RegistryFirstRunChoice]");
  lines.push("  let primary: RegistryFirstRunButton?");
  lines.push("  let secondary: RegistryFirstRunButton?");
  lines.push("  /// Replaces `secondary` once the step's work is done (paired, imported).");
  lines.push("  let afterDone: RegistryFirstRunButton?");
  lines.push("  /// Quiet text buttons under the primary button.");
  lines.push("  let links: [RegistryFirstRunButton]");
  lines.push("  let hints: [RegistryFirstRunHint]");
  lines.push("  /// The line under the QR code of a `devices` step.");
  lines.push("  let qrDetail: String?");
  lines.push("}");
  lines.push("");
  lines.push("/// One task of the starter project (`firstRun.starterProject.tasks`, #812).");
  lines.push("struct RegistryStarterTask: Sendable, Hashable {");
  lines.push("  let key: String");
  lines.push("  let title: String");
  lines.push("  let notes: String?");
  lines.push("  let today: Bool");
  lines.push("  /// The question of the seeded Discuss turn, with its tap-to-answer options.");
  lines.push("  let question: String?");
  lines.push("  let options: [String]");
  lines.push("}");
  lines.push("");
  lines.push("enum RegistryFirstRun {");
  lines.push(`  static let featureId: String = ${swiftStr(fr.featureId)}`);
  lines.push(`  /// The synced setting that records a finished first run, so a second device skips it.`);
  lines.push(`  static let completionSetting: String = ${swiftStr(fr.completionSetting)}`);
  lines.push(`  static let connectorUrl: String = ${swiftStr(fr.connectorUrl)}`);
  lines.push(`  static let claudeDirectoryUrl: String = ${swiftStr(fr.claudeDirectoryUrl)}`);
  lines.push("  /// The one link to every app; the `devices` step shows it as a QR code and a link (ADR 0076).");
  lines.push(`  static let getUrl: String = ${swiftStr(fr.getUrl)}`);
  const frBack = fr.chrome.find((c) => c.id === "back");
  lines.push(`  static let backTitle: String = ${L(frBack.label, frBack, "label")}`);
  lines.push(`  static let setupPrompt: String = ${L(fr.prompts.setup, fr.prompts, "setup")}`);
  lines.push(`  static let firstPrompt: String = ${L(fr.prompts.first, fr.prompts, "first")}`);
  lines.push("  /// The one-time line after the first task saved on Today (#814).");
  lines.push(`  static let firstSaveCue: String = ${L(fr.firstSaveCue, fr, "firstSaveCue")}`);
  {
    const sp = fr.starterProject;
    lines.push("  /// The starter project a new account gets once (#812).");
    lines.push(`  static let starterProjectTitle: String = ${L(sp.title, sp, "title")}`);
    lines.push(`  static let starterProjectNotes: String = ${L(sp.body, sp, "body")}`);
    lines.push("  static let starterTasks: [RegistryStarterTask] = [");
    for (const t of sp.tasks) {
      const opts = (t.discuss?.options ?? []).map((o) => L(o.label, o, "label")).join(", ");
      lines.push(`    RegistryStarterTask(key: ${swiftStr(t.key)}, title: ${L(t.title, t, "title")}, notes: ${LOpt(t.detail, t, "detail")}, today: ${t.today === true}, question: ${LOpt(t.discuss?.body, t.discuss ?? {}, "body")}, options: [${opts}]),`);
    }
    lines.push("  ]");
  }
  lines.push("  static let steps: [RegistryFirstRunStep] = [");
  for (const st of fr.steps) {
    const points = (st.points ?? []).filter((pt) => !pt.platforms || pt.platforms.some((p) => ["ios", "ipados", "macos"].includes(p))).map((pt) => `RegistryFirstRunPoint(icon: ${swiftStr(pt.icon)}, title: ${L(pt.title, pt, "title")}, detail: ${L(pt.detail, pt, "detail")})`).join(", ");
    const choices = (st.choices ?? []).map((ch) => `RegistryFirstRunChoice(id: ${swiftStr(ch.id)}, icon: ${swiftStr(ch.icon)}, title: ${L(ch.title, ch, "title")}, detail: ${L(ch.detail, ch, "detail")}, action: ${swiftCaseRef(ch.action)}, value: ${swiftOptStr(ch.value)}, platforms: [${(ch.platforms ?? []).map(swiftStr).join(", ")}])`).join(", ");
    lines.push(`    RegistryFirstRunStep(id: ${swiftCaseRef(st.id)}, kind: ${swiftStr(st.kind)}, icon: ${swiftStr(st.icon)}, title: ${L(st.title, st, "title")}, body: ${st.body === undefined ? '""' : L(st.body, st, "body")}, footnote: ${LOpt(st.footnote, st, "footnote")}, returningTitle: ${LOpt(st.returningTitle, st, "returningTitle")}, returningBody: ${LOpt(st.returningBody, st, "returningBody")}, skipWhen: ${swiftOptStr(st.skipWhen)}, requires: ${swiftOptStr(st.requires)}, completesGetStartedStep: ${swiftOptStr(st.completesGetStartedStep)}, platforms: [${(st.platforms ?? []).map(swiftStr).join(", ")}], featureId: ${swiftOptStr(st.featureId)}, points: [${points}], choices: [${choices}], primary: ${frButton(st.primary)}, secondary: ${frButton(st.secondary)}, afterDone: ${frButton(st.afterDone)}, links: [${(st.links ?? []).filter((b) => !b.platforms || b.platforms.some((p) => ["ios", "ipados", "macos"].includes(p))).map(frButton).join(", ")}], hints: [${(st.hints ?? []).map((h) => `RegistryFirstRunHint(text: ${L(h.detail, h, "detail")}, platforms: [${(h.platforms ?? []).map(swiftStr).join(", ")}])`).join(", ")}], qrDetail: ${LOpt(st.qr?.detail, st.qr ?? {}, "detail")}),`);
  }
  lines.push("  ]");
  lines.push("}");
  lines.push("");
}
