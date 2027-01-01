import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assert } from "./lib/common.mjs";
import { DATE_BOARD_ATTRIBUTES, DATE_BOARD_GROUPS, DATE_BOARD_ROW_KINDS, TASK_ATTRIBUTE_INLINE_TIERS, TASK_PAGE_BLOCK_KINDS, TASK_PAGE_DEPTHS } from "./task-surfaces.mjs";
import { BY_KEY, L, LOpt, camelId, swiftCaseRef, swiftStr } from "./lib/swift.mjs";
import * as L10N from "./l10n.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function extractSwiftSwitchCases(filePath, marker) {
  const src = fs.readFileSync(path.join(REPO_ROOT, filePath), "utf8");
  const start = src.indexOf(marker);
  assert(start >= 0, `taskPage renderer check: ${filePath} missing marker "${marker}"`);
  const end = src.indexOf("\n  }", start);
  const slice = end > start ? src.slice(start, end) : src.slice(start);
  const out = new Set();
  for (const line of slice.matchAll(/^\s*case\s+([^:]+):/gm)) {
    for (const m of line[1].matchAll(/\.([a-z]+)\b/g)) out.add(m[1]);
  }
  return out;
}

function readTaskPageRenderers() {
  const swiftUi = () => extractSwiftSwitchCases("Septena/Shell/Tasks/TaskComposer.swift", "private func blockView(");
  const appKit = () => extractSwiftSwitchCases("Septena/App/SeptenaKitInspector.swift", "switch block.kind {");
  const android = () => {
    const src = fs.readFileSync(path.join(REPO_ROOT, "android/app/src/main/kotlin/app/septena/android/ui/TaskDetailScreen.kt"), "utf8");
    const start = src.indexOf("TaskPageBlockKinds.HEADER ->");
    assert(start >= 0, 'taskPage renderer check: TaskDetailScreen.kt missing "TaskPageBlockKinds.HEADER ->"');
    const out = new Set();
    for (const m of src.slice(start).matchAll(/TaskPageBlockKinds\.([A-Z_]+)\s*->/g)) out.add(m[1].toLowerCase());
    return out;
  };
  const web = () => {
    const src = fs.readFileSync(path.join(REPO_ROOT, "web/src/lib/taskPage.ts"), "utf8");
    const m = src.match(/WEB_TASK_PAGE_KINDS[^=]*=\s*\[([\s\S]*?)\]/);
    assert(m, "taskPage renderer check: web/src/lib/taskPage.ts missing WEB_TASK_PAGE_KINDS");
    return new Set([...m[1].matchAll(/"([a-z]+)"/g)].map((x) => x[1]));
  };
  const desktop = () => {
    const src = fs.readFileSync(path.join(REPO_ROOT, "desktop/src/main/kotlin/app/septena/desktop/DesktopTaskEditor.kt"), "utf8");
    const m = src.match(/DESKTOP_TASK_PAGE_KINDS[^=]*=\s*setOf\(([\s\S]*?)\)/);
    assert(m, "taskPage renderer check: DesktopTaskEditor.kt missing DESKTOP_TASK_PAGE_KINDS");
    return new Set([...m[1].matchAll(/TaskPageBlockKinds\.([A-Z_]+)/g)].map((x) => x[1].toLowerCase()));
  };
  return { ios: swiftUi, ipados: swiftUi, macos: appKit, android, web, windows: desktop, linux: desktop };
}

/**
 * ADR 0028 check 4 / docs/TASK_PAGE_SPEC.md §1 (#1558): every platform claiming
 * `task.page` ships must have a renderer for every block kind whose feature ships there.
 */
export function validateTaskPageRenderers(page, caps, renderedByPlatform = null) {
  const pageCap = caps.capabilities[page.featureId];
  assert(pageCap, `surfaces.json: unknown capability ${page.featureId}`);
  const readers = renderedByPlatform ?? readTaskPageRenderers();
  for (const [platform, readKinds] of Object.entries(readers)) {
    if (pageCap[platform] !== "ships") continue;
    const rendered = typeof readKinds === "function" ? readKinds() : new Set(readKinds);
    for (const block of page.blocks) {
      const blockCap = caps.capabilities[block.featureId];
      if (blockCap && blockCap[platform] !== "ships" && blockCap[platform] !== "partial") continue;
      assert(
        rendered.has(block.kind),
        `surfaces.json: ${platform} claims ${page.featureId} ships, but has no renderer for taskPage block kind "${block.kind}"`,
      );
    }
  }
}

export function validateSurfaces(surfaces, icons, caps, plans) {
  assert(surfaces.version === 1, "surfaces.json: version must be 1");
  assert(surfaces.notices.maxConcurrentExplainers === 1, "surfaces.json: maxConcurrentExplainers must be 1");
  const ls = surfaces.listSort;
  assert(ls && ls.icon in icons.icons, "surfaces.json: listSort missing or unknown icon");
  assert(ls.featureId in caps.capabilities, `surfaces.json: listSort unknown featureId "${ls.featureId}"`);
  assert(typeof ls.menuTitle === "string" && ls.menuTitle.length > 0, "surfaces.json: listSort.menuTitle missing");
  assert(typeof ls.sortedBy === "string" && ls.sortedBy.includes("{sort}"), "surfaces.json: listSort.sortedBy must contain {sort}");
  const upsellIds = new Set(plans.upsells.map((u) => u.id));
  for (const n of surfaces.notices.items) {
    assert(n.icon in icons.icons, `surfaces.json: notice ${n.id} unknown icon "${n.icon}"`);
    assert(n.featureId in caps.capabilities, `surfaces.json: notice ${n.id} unknown featureId "${n.featureId}"`);
    // An upsell notice takes its title and detail from plans.json `upsells`
    // (spec §3.2): one copy of the words, never a second one here.
    if (n.upsell !== undefined) {
      assert(upsellIds.has(n.upsell), `surfaces.json: notice ${n.id} unknown upsell "${n.upsell}"`);
      assert(n.title === undefined && n.detail === undefined && n.platformDetails === undefined,
        `surfaces.json: notice ${n.id} is an upsell; its title and detail come from plans.json`);
    }
  }
  assert(surfaces.prompts.safetyContract.cancelIsDefaultButton === true, "surfaces.json: cancelIsDefaultButton must be true");
  for (const p of surfaces.prompts.items) {
    assert(p.featureId in caps.capabilities, `surfaces.json: prompt ${p.id} unknown featureId "${p.featureId}"`);
  }
  const attrIds = new Set();
  for (const attr of surfaces.taskAttributes) {
    assert(!attrIds.has(attr.id), `surfaces.json: duplicate attribute ${attr.id}`);
    attrIds.add(attr.id);
    assert(["field", "inline", "popover", "chip"].includes(attr.surfaceTier), `surfaces.json: attribute ${attr.id} unknown surfaceTier "${attr.surfaceTier}"`);
    assert(attr.icon in icons.icons, `surfaces.json: attribute ${attr.id} unknown icon "${attr.icon}"`);
    assert(attr.featureId in caps.capabilities, `surfaces.json: attribute ${attr.id} unknown featureId "${attr.featureId}"`);
    // An on/off attribute shows a filled symbol while on, so its icon must declare one.
    if (attr.toggle === true) {
      assert(typeof icons.icons[attr.icon]?.sfSymbolOn === "string", `surfaces.json: toggle attribute ${attr.id} needs an icon with sfSymbolOn`);
    }
    // Inline disclosure (docs/TASK_DISCLOSURE_SPEC.md): where the attribute sits
    // in the quick editor when it has no value. A set value always shows as a pill.
    assert(TASK_ATTRIBUTE_INLINE_TIERS.has(attr.inline), `surfaces.json: attribute ${attr.id} needs inline from ${[...TASK_ATTRIBUTE_INLINE_TIERS].join(", ")}`);
    assert((attr.inline === "folded") === (attr.foldsInto !== undefined), `surfaces.json: attribute ${attr.id} needs foldsInto exactly when inline is "folded"`);
  }
  for (const attr of surfaces.taskAttributes) {
    if (attr.foldsInto === undefined) continue;
    const host = surfaces.taskAttributes.find((a) => a.id === attr.foldsInto);
    assert(host?.inline === "icon", `surfaces.json: attribute ${attr.id} folds into "${attr.foldsInto}", which must be an inline icon attribute`);
  }
  assert(surfaces.taskAttributes.filter((a) => a.inline === "icon").length <= 4, "surfaces.json: at most four inline icon attributes (docs/TASK_DISCLOSURE_SPEC.md)");
  // The task page (ADR 0029, docs/TASK_PAGE_SPEC.md): ordered blocks from a
  // closed set of kinds. Each platform writes one renderer per kind; the
  // registry holds order, depth and gating, never geometry (ADR 0028).
  const page = surfaces.taskPage;
  assert(page && Array.isArray(page.blocks) && page.blocks.length > 0, "surfaces.json: taskPage.blocks missing");
  assert(page.featureId in caps.capabilities, `surfaces.json: taskPage unknown featureId "${page.featureId}"`);
  const blockIds = new Set();
  for (const b of page.blocks) {
    assert(!blockIds.has(b.id), `surfaces.json: duplicate taskPage block ${b.id}`);
    blockIds.add(b.id);
    assert(TASK_PAGE_BLOCK_KINDS.has(b.kind), `surfaces.json: taskPage block ${b.id} unknown kind "${b.kind}"`);
    assert(Array.isArray(b.depths) && b.depths.length > 0 && b.depths.every((d) => TASK_PAGE_DEPTHS.has(d)), `surfaces.json: taskPage block ${b.id} needs depths from ${[...TASK_PAGE_DEPTHS].join(", ")}`);
    assert(b.featureId in caps.capabilities, `surfaces.json: taskPage block ${b.id} unknown featureId "${b.featureId}"`);
    if (b.attribute !== undefined) assert(attrIds.has(b.attribute), `surfaces.json: taskPage block ${b.id} unknown attribute "${b.attribute}"`);
    if (b.leadsAt !== undefined) {
      assert(Array.isArray(b.leadsAt) && b.leadsAt.every((d) => b.depths.includes(d)), `surfaces.json: taskPage block ${b.id} leadsAt must name depths the block shows at`);
    }
    if (b.inlineWhenSet !== undefined) {
      assert(b.inlineWhenSet === true && b.depths.includes("inline") && b.depths.includes("page"), `surfaces.json: taskPage block ${b.id} inlineWhenSet must be true and needs the inline and page depths`);
    }
    if (b.inlineWhenStarted !== undefined) {
      assert(b.inlineWhenStarted === true && b.depths.includes("inline"), `surfaces.json: taskPage block ${b.id} inlineWhenStarted must be true and needs the inline depth`);
    }
    if (["checklist", "attachments", "references", "conversation", "history"].includes(b.kind)) {
      assert(typeof b.label === "string" || b.attribute !== undefined, `surfaces.json: taskPage block ${b.id} needs a label or an attribute`);
    }
    // The agent prompt copy (docs/AGENT_PROMPT_SPEC.md): the kickers, the
    // question when a hand-off has no note, and the line after Accept.
    if (b.kind === "conversation") {
      for (const k of ["askKicker", "reviewKicker", "reviewFallback", "acceptedLabel", "recommendedLabel", "submitTitle", "answeredToast", "editTaskTitle", "turnFromOnDevice", "turnFromClaude", "turnFromCloud"]) {
        assert(typeof b[k] === "string" && b[k].length > 0, `surfaces.json: taskPage block ${b.id} needs ${k}`);
      }
    }
    // Provenance (who added the task) is permanent metadata: the label, the
    // name a human author shows as, the name for an agent row that carries
    // no `sourceClient`, and the agent glyph the row and the page share.
    if (b.kind === "provenance") {
      for (const k of ["label", "selfLabel", "agentFallbackName"]) {
        assert(typeof b[k] === "string" && b[k].length > 0, `surfaces.json: taskPage block ${b.id} needs ${k}`);
      }
      assert(b.icon in icons.icons, `surfaces.json: taskPage block ${b.id} unknown icon "${b.icon}"`);
    }
  }
  for (const kind of TASK_PAGE_BLOCK_KINDS) {
    assert(page.blocks.filter((b) => b.kind === kind).length === 1, `surfaces.json: taskPage needs exactly one "${kind}" block`);
  }
  validateTaskPageRenderers(page, caps);
}


export function swiftSurfaces(lines, bundle, ctx) {
  const { icons, actions, surfaces } = bundle;
  const { emitIdEnum } = ctx;
  // 8. Surfaces (Notices, Prompts, Toasts, Task Attributes)
  // Templates (`{name}` placeholders, plural forms) become functions; the
  // shell passes the values and gets localized text back (ADR 0020).
  const tmplFn = (name, key) => {
    const t = L10N.swiftTemplate(BY_KEY, key);
    return `  static func ${name}(${t.params}) -> String { ${t.body} }`;
  };
  const tmplKey = (v, obj, field) => obj?.l10nKeys?.[field] ?? (typeof v === "string" ? v : v.other);
  ctx.tmplKey = tmplKey;
  const isTmpl = (v) => typeof v !== "string" || L10N.placeholdersOf(v).length > 0;
  /** Swift expression for a field that may be a template, with Swift locals named like its placeholders. */
  const expr = (v, obj, field) => (isTmpl(v) ? L10N.swiftTemplate(BY_KEY, tmplKey(v, obj, field)).body : L(v, obj, field));

  emitIdEnum("RegistryNoticeID", "Canonical notice IDs (`registry/surfaces.json` `notices`).", surfaces.notices.items.map((n) => n.id));
  lines.push("/// One notice in a task list (`registry/surfaces.json` `notices`). A notice whose");
  lines.push("/// title has a count gets a title function in `RegistryNotices` instead of `title`.");
  lines.push("struct RegistryNotice: Sendable, Hashable, Identifiable {");
  lines.push("  let id: RegistryNoticeID");
  lines.push("  let kind: String");
  lines.push("  let priority: Int");
  lines.push("  let iconId: String");
  lines.push("  let sfSymbol: String");
  lines.push("  let dismissScope: String");
  lines.push("  let dismissible: Bool");
  lines.push("  let explainerSlot: Bool");
  lines.push("  let featureId: String");
  lines.push("  let title: String?");
  lines.push("  let detail: String?");
  lines.push("  /// Platform key (`ios`, `ipados`, `macos`, …) → detail that replaces `detail` there.");
  lines.push("  let platformDetails: [String: String]");
  lines.push("  let primaryTitle: String?");
  lines.push("  /// The `registry/plans.json` upsell this notice shows. Its title and detail");
  lines.push("  /// come from `RegistryPlans.upsell(_:)`, never from this row.");
  lines.push("  let upsellId: String?");
  lines.push("  let steps: [RegistryNoticeStep]");
  lines.push("  func detail(for platform: String) -> String? { platformDetails[platform] ?? detail }");
  lines.push("}");
  lines.push("");
  lines.push("struct RegistryNoticeStep: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  let title: String");
  lines.push("  let detail: String");
  lines.push("  let platformDetails: [String: String]");
  lines.push("  func detail(for platform: String) -> String { platformDetails[platform] ?? detail }");
  lines.push("}");
  lines.push("");
  const platformMap = (obj) => {
    const pairs = [];
    for (const pd of obj.platformDetails ?? []) for (const pl of pd.platforms) pairs.push(`${swiftStr(pl)}: ${L(pd.detail, pd, "detail")}`);
    return pairs.length ? `[${pairs.join(", ")}]` : "[:]";
  };
  lines.push("enum RegistryNotices {");
  lines.push(`  static let maxConcurrentExplainers: Int = ${surfaces.notices.maxConcurrentExplainers}`);
  lines.push("  /// The close button's title and accessibility label on every notice.");
  lines.push(`  static let dismissTitle: String = ${L(surfaces.notices.dismissTitle, surfaces.notices, "dismissTitle")}`);
  lines.push("  static let all: [RegistryNotice] = [");
  for (const n of surfaces.notices.items) {
    const title = n.title === undefined || isTmpl(n.title) ? "nil" : L(n.title, n, "title");
    const steps = (n.steps ?? []).map((st) => `RegistryNoticeStep(id: ${swiftStr(st.id)}, title: ${L(st.title, st, "title")}, detail: ${L(st.detail, st, "detail")}, platformDetails: ${platformMap(st)})`).join(", ");
    lines.push(`    RegistryNotice(id: ${swiftCaseRef(n.id)}, kind: ${swiftStr(n.kind)}, priority: ${n.priority}, iconId: ${swiftStr(n.icon)}, sfSymbol: ${swiftStr(icons.icons[n.icon].sfSymbol)}, dismissScope: ${swiftStr(n.dismissScope)}, dismissible: ${Boolean(n.dismissible)}, explainerSlot: ${Boolean(n.explainerSlot)}, featureId: ${swiftStr(n.featureId)}, title: ${title}, detail: ${LOpt(n.detail, n, "detail")}, platformDetails: ${platformMap(n)}, primaryTitle: ${LOpt(n.primaryTitle, n, "primaryTitle")}, upsellId: ${n.upsell === undefined ? "nil" : swiftStr(n.upsell)}, steps: [${steps}]),`);
  }
  lines.push("  ]");
  lines.push("  static let byId: [RegistryNoticeID: RegistryNotice] = Dictionary(uniqueKeysWithValues: all.map { ($0.id, $0) })");
  for (const n of surfaces.notices.items) {
    if (n.title !== undefined && isTmpl(n.title)) lines.push(tmplFn(`${n.id}Title`, tmplKey(n.title, n, "title")));
  }
  lines.push("}");
  lines.push("");

  const pr = surfaces.prompts;
  emitIdEnum("RegistryPromptID", "Canonical prompt IDs (`registry/surfaces.json` `prompts`).", [...pr.items, ...pr.text].map((p) => p.id));
  emitIdEnum("RegistryPromptOptionID", "Canonical fork-prompt option IDs (`registry/surfaces.json` `prompts.items[].options`).", [...new Set(pr.items.flatMap((p) => (p.options ?? []).map((o) => o.id)))]);
  lines.push("/// Destructive and fork confirmation copy (`registry/surfaces.json` `prompts`).");
  lines.push("struct RegistryPromptCopy: Sendable, Hashable {");
  lines.push("  let id: RegistryPromptID");
  lines.push("  let title: String");
  lines.push("  let message: String");
  lines.push("  let confirmTitle: String?");
  lines.push("  /// Fork prompts only: the choices, in order.");
  lines.push("  let options: [RegistryPromptOption]");
  lines.push("}");
  lines.push("");
  lines.push("struct RegistryPromptOption: Sendable, Hashable, Identifiable {");
  lines.push("  let id: RegistryPromptOptionID");
  lines.push("  let title: String");
  lines.push("}");
  lines.push("");
  lines.push("/// A prompt that asks for a name (`registry/surfaces.json` `prompts.text`).");
  lines.push("struct RegistryTextPrompt: Sendable, Hashable, Identifiable {");
  lines.push("  let id: RegistryPromptID");
  lines.push("  let title: String");
  lines.push("  let placeholder: String");
  lines.push("  let confirmTitle: String");
  lines.push("}");
  lines.push("");
  const promptCopy = (p, title, message) => {
    const opts = (p.options ?? []).map((o) => `RegistryPromptOption(id: ${swiftCaseRef(o.id)}, title: ${L(o.title, o, "title")})`).join(", ");
    return `RegistryPromptCopy(id: ${swiftCaseRef(p.id)}, title: ${title}, message: ${message}, confirmTitle: ${LOpt(p.confirmTitle, p, "confirmTitle")}, options: [${opts}])`;
  };
  lines.push("enum RegistryPrompts {");
  lines.push(`  static let cancelTitle: String = ${L(pr.cancelTitle, pr, "cancelTitle")}`);
  lines.push(`  static let errorTitle: String = ${L(pr.error.title, pr.error, "title")}`);
  lines.push(`  static let errorConfirmTitle: String = ${L(pr.error.confirmTitle, pr.error, "confirmTitle")}`);
  lines.push("  /// Prompts with fixed copy. Prompts with counts or names are functions below.");
  lines.push("  static let fixed: [RegistryPromptID: RegistryPromptCopy] = [");
  for (const p of pr.items) {
    if (p.variants || isTmpl(p.title) || isTmpl(p.message)) continue;
    lines.push(`    ${swiftCaseRef(p.id)}: ${promptCopy(p, L(p.title, p, "title"), L(p.message, p, "message"))},`);
  }
  lines.push("  ]");
  lines.push("  static let text: [RegistryPromptID: RegistryTextPrompt] = [");
  for (const t of pr.text) {
    lines.push(`    ${swiftCaseRef(t.id)}: RegistryTextPrompt(id: ${swiftCaseRef(t.id)}, title: ${L(t.title, t, "title")}, placeholder: ${L(t.placeholder, t, "placeholder")}, confirmTitle: ${L(t.confirmTitle, t, "confirmTitle")}),`);
  }
  lines.push("  ]");
  for (const cp of pr.countPhrases) lines.push(tmplFn(`${camelId(cp.id)}Phrase`, tmplKey(cp.label, cp, "label")));
  for (const p of pr.items) {
    if (p.variants) {
      // The first variant whose `when` counts match wins; the last has no `when`.
      const counts = p.counts ?? [];
      const params = ["name: String", ...counts.map((c) => `${c}: Int`)].join(", ");
      lines.push(`  static func ${p.id}(${params}) -> RegistryPromptCopy {`);
      lines.push(`    let name = name.isEmpty ? ${L(p.untitledName, p, "untitledName")} : name`);
      const used = new Set(p.variants.flatMap((v) => [...L10N.placeholdersOf(v.title), ...L10N.placeholdersOf(v.message)]));
      for (const c of counts) {
        const singular = c.replace(/s$/, "");
        if (used.has(`${singular}Phrase`)) lines.push(`    let ${singular}Phrase = ${camelId(c)}Phrase(count: ${c})`);
      }
      for (const v of p.variants) {
        const cond = Object.entries(v.when ?? {}).map(([c, n]) => `${c} == ${n}`).join(" && ");
        const ret = `return ${promptCopy(p, expr(v.title, v, "title"), expr(v.message, v, "message"))}`;
        lines.push(cond ? `    if ${cond} { ${ret} }` : `    ${ret}`);
      }
      lines.push("  }");
    } else if (isTmpl(p.title) || isTmpl(p.message)) {
      const names = [...new Set([...L10N.placeholdersOf(typeof p.title === "string" ? p.title : p.title.other), ...L10N.placeholdersOf(p.message), ...(typeof p.title === "string" ? [] : ["count"])])];
      const params = names.map((n) => `${n}: ${L10N.INT_PLACEHOLDERS.has(n) ? "Int" : "String"}`).join(", ");
      lines.push(`  static func ${p.id}(${params}) -> RegistryPromptCopy {`);
      lines.push(`    ${promptCopy(p, expr(p.title, p, "title"), expr(p.message, p, "message"))}`);
      lines.push("  }");
    }
  }
  lines.push("}");
  lines.push("");

  lines.push("/// Snackbar copy (`registry/surfaces.json` `toasts`).");
  lines.push("enum RegistryToasts {");
  lines.push("  /// How long a snackbar stays (`registry/rules.json` `toastDurationSeconds`).");
  lines.push("  static let durationSeconds: Double = Double(RegistryRules.toastDurationSeconds)");
  for (const [id, t] of Object.entries(surfaces.toasts.templates)) {
    const tmpl = L10N.swiftTemplate(BY_KEY, tmplKey(t.format, t, "format"));
    if (t.emptyTitleFormat !== undefined) {
      const ph = L10N.placeholdersOf(t.format)[0];
      lines.push(`  static func ${id}(${tmpl.params}) -> String { ${ph}.isEmpty ? ${L(t.emptyTitleFormat, t, "emptyTitleFormat")} : ${tmpl.body} }`);
    } else {
      lines.push(`  static func ${id}(${tmpl.params}) -> String { ${tmpl.body} }`);
    }
  }
  lines.push("}");
  lines.push("");

  emitIdEnum("RegistryTaskAttributeID", "Canonical task attribute IDs (`registry/surfaces.json` `taskAttributes`).", surfaces.taskAttributes.map((a) => a.id));
  lines.push("/// One task attribute (`registry/surfaces.json` `taskAttributes`): a composer");
  lines.push("/// pill, an inspector row and a picker title. `surfaceTier` `field` is an");
  lines.push("/// always-visible field (notes), not a pill. `chip` is a transient composer");
  lines.push("/// chip shown only on a blank new task (Paste), not a pill. `editOnly` needs a saved task.");
  lines.push("struct RegistryTaskAttribute: Sendable, Hashable, Identifiable {");
  lines.push("  let id: RegistryTaskAttributeID");
  lines.push("  let label: String");
  lines.push("  let iconId: String");
  lines.push("  let sfSymbol: String");
  lines.push("  let commitContract: String");
  lines.push("  let surfaceTier: String");
  lines.push("  let featureId: String");
  lines.push("  let editOnly: Bool");
  lines.push("  /// Pill text while the attribute's work runs (Discuss).");
  lines.push("  let workingLabel: String?");
  lines.push("  /// Where the attribute sits in the quick editor when it has no value");
  lines.push("  /// (docs/TASK_DISCLOSURE_SPEC.md): field, icon, folded, more or page.");
  lines.push("  let inline: String");
  lines.push("  /// The attribute whose picker holds this one (Deadline and Remind fold into When).");
  lines.push("  let foldsInto: RegistryTaskAttributeID?");
  lines.push("  var isPill: Bool { surfaceTier == \"inline\" || surfaceTier == \"popover\" }");
  lines.push("  /// The attribute's symbol in its state: the filled variant while set or on.");
  lines.push("  func sfSymbol(on: Bool) -> String { RegistryIcons.sfSymbol(for: iconId, on: on) }");
  lines.push("  /// The attribute shows on `platform` when its capability ships (ADR 0015).");
  lines.push("  func applies(to platform: String) -> Bool { RegistryCapabilities.isAvailable(featureId, on: platform) }");
  lines.push("}");
  lines.push("");
  lines.push("enum RegistrySurfaces {");
  const { magicPlusHint } = surfaces.webMessages;
  lines.push(`  static let magicPlusHint: String = ${L(magicPlusHint.label, magicPlusHint, "label")}`);
  lines.push("  static let taskAttributes: [RegistryTaskAttribute] = [");
  for (const a of surfaces.taskAttributes) {
    lines.push(`    RegistryTaskAttribute(id: ${swiftCaseRef(a.id)}, label: ${L(a.label, a, "label")}, iconId: ${swiftStr(a.icon)}, sfSymbol: ${swiftStr(icons.icons[a.icon].sfSymbol)}, commitContract: ${swiftStr(a.commitContract)}, surfaceTier: ${swiftStr(a.surfaceTier)}, featureId: ${swiftStr(a.featureId)}, editOnly: ${a.editOnly === true}, workingLabel: ${LOpt(a.workingLabel, a, "workingLabel")}, inline: ${swiftStr(a.inline)}, foldsInto: ${a.foldsInto === undefined ? "nil" : swiftCaseRef(a.foldsInto)}),`);
  }
  lines.push("  ]");
  lines.push("  /// The pills that show on `platform`, in rail order (every attribute except");
  lines.push("  /// fields and chips, whose capability ships there).");
  lines.push("  static func taskAttributePills(on platform: String) -> [RegistryTaskAttribute] {");
  lines.push("    taskAttributes.filter { $0.isPill && $0.applies(to: platform) }");
  lines.push("  }");
  // Inline disclosure (docs/TASK_DISCLOSURE_SPEC.md).
  const boardOwned = [...new Set(surfaces.taskDateBoard.rows.map((r) => actions.actions[r.action]?.opensAttribute).filter(Boolean))];
  lines.push("  /// The attributes of one inline tier on `platform`, in registry order (docs/TASK_DISCLOSURE_SPEC.md).");
  lines.push("  static func inlineAttributes(_ tier: String, on platform: String) -> [RegistryTaskAttribute] {");
  lines.push("    taskAttributes.filter { $0.inline == tier && $0.applies(to: platform) }");
  lines.push("  }");
  lines.push("  /// The attributes that already have a When picker row of their own (`taskDateBoard`).");
  lines.push(`  static let dateBoardOwnedAttributes: Set<RegistryTaskAttributeID> = [${boardOwned.map(swiftCaseRef).join(", ")}]`);
  lines.push("  /// The attributes folded into `host`, in registry order. `withoutBoardRows`:");
  lines.push("  /// leave out those the When picker already has a row for (Repeat).");
  lines.push("  static func foldedAttributes(into host: RegistryTaskAttributeID, withoutBoardRows: Bool = false, on platform: String) -> [RegistryTaskAttribute] {");
  lines.push("    taskAttributes.filter { $0.foldsInto == host && $0.applies(to: platform) && (!withoutBoardRows || !dateBoardOwnedAttributes.contains($0.id)) }");
  lines.push("  }");
  lines.push("  /// The attribute with `id`.");
  lines.push("  static func taskAttribute(_ id: RegistryTaskAttributeID) -> RegistryTaskAttribute {");
  lines.push("    guard let a = taskAttributes.first(where: { $0.id == id }) else { preconditionFailure(\"unknown task attribute \\(id)\") }");
  lines.push("    return a");
  lines.push("  }");
  lines.push("  /// Count text for a pill value (`countLabel`), or nil when the attribute has none.");
  lines.push("  static func taskAttributeCount(_ id: RegistryTaskAttributeID, count: Int) -> String? {");
  lines.push("    switch id {");
  for (const a of surfaces.taskAttributes) {
    if (a.countLabel === undefined) continue;
    lines.push(`    case ${swiftCaseRef(a.id)}: return ${L10N.swiftTemplate(BY_KEY, tmplKey(a.countLabel, a, "countLabel")).body}`);
  }
  lines.push("    default: return nil");
  lines.push("    }");
  lines.push("  }");
  // The task page (ADR 0029): ordered blocks, each shown at the depths it names.
  const attrLabel = new Map(surfaces.taskAttributes.map((a) => [a.id, L(a.label, a, "label")]));
  lines.push("  /// The task page (`surfaces.json` `taskPage`, ADR 0029) in block order.");
  lines.push("  static let taskPageBlocks: [RegistryTaskPageBlock] = [");
  for (const b of surfaces.taskPage.blocks) {
    const label = b.label !== undefined ? L(b.label, b, "label") : b.attribute !== undefined ? attrLabel.get(b.attribute) : "nil";
    lines.push(`    RegistryTaskPageBlock(id: ${swiftStr(b.id)}, kind: .${b.kind}, depths: [${b.depths.map((d) => "." + d).join(", ")}], label: ${label}, attributeId: ${b.attribute === undefined ? "nil" : swiftCaseRef(b.attribute)}, featureId: ${swiftStr(b.featureId)}, editOnly: ${b.editOnly === true}, inlineWhenStarted: ${b.inlineWhenStarted === true}, inlineWhenSet: ${b.inlineWhenSet === true}, leadsAt: [${(b.leadsAt ?? []).map((d) => "." + d).join(", ")}]),`);
  }
  lines.push("  ]");
  lines.push("  /// The blocks a host renders at `depth` on `platform`, in order. A create");
  lines.push("  /// (no saved task yet) passes `isEditing: false` to drop `editOnly` blocks. At the");
  lines.push("  /// inline depth an `inlineWhenStarted` block shows only once the task's");
  lines.push("  /// conversation has started (`conversationStarted`) or the person opened it.");
  lines.push("  /// `shownKinds` (docs/TASK_DISCLOSURE_SPEC.md): at the inline depth an");
  lines.push("  /// `inlineWhenSet` block shows only when its kind is in the set (it has content");
  lines.push("  /// or the person opened it). nil: no filter.");
  lines.push("  static func taskPageBlocks(_ depth: RegistryTaskPageDepth, on platform: String, isEditing: Bool = true, conversationStarted: Bool = false, shownKinds: Set<RegistryTaskPageBlockKind>? = nil) -> [RegistryTaskPageBlock] {");
  lines.push("    let shown = taskPageBlocks.filter {");
  lines.push("      $0.depths.contains(depth) && $0.applies(to: platform) && (isEditing || !$0.editOnly)");
  lines.push("        && (depth != .inline || !$0.inlineWhenStarted || conversationStarted || shownKinds?.contains($0.kind) == true)");
  lines.push("        && (depth != .inline || !$0.inlineWhenSet || shownKinds == nil || shownKinds?.contains($0.kind) == true)");
  lines.push("    }");
  lines.push("    // A block that `leadsAt` this depth moves up, right after the header");
  lines.push("    // (docs/AGENT_QUESTIONS_SPEC.md §2: the question comes first).");
  lines.push("    let leading = shown.filter { $0.leadsAt.contains(depth) }");
  lines.push("    guard !leading.isEmpty else { return shown }");
  lines.push("    let rest = shown.filter { !$0.leadsAt.contains(depth) }");
  lines.push("    let headerCount = rest.prefix { $0.kind == .header }.count");
  lines.push("    return Array(rest.prefix(headerCount)) + leading + Array(rest.dropFirst(headerCount))");
  lines.push("  }");
  lines.push("  /// The rows under the date board's day strip, in order (`surfaces.json` `taskDateBoard`).");
  lines.push("  static let dateBoardRows: [RegistryDateBoardRow] = [");
  for (const r of surfaces.taskDateBoard.rows) {
    const action = actions.actions[r.action];
    const label = action ? L(action.title, action, "title") : L(r.label, r, "label");
    const own = (r.attributeLabels ?? []).map((l) => `.${l.attribute}: ${L(l.label, l, "label")}`).join(", ");
    lines.push(`    RegistryDateBoardRow(id: ${swiftStr(r.id)}, kind: .${r.kind}, group: .${r.group}, label: ${label}, attributeLabels: [${own || ":"}], sfSymbol: ${swiftStr(icons.icons[r.icon].sfSymbol)}, attributes: [${r.attributes.map((a) => "." + a).join(", ")}], featureId: ${swiftStr(r.featureId)}),`);
  }
  lines.push("  ]");
  lines.push("  static func dateBoardRows(for attribute: RegistryDateBoardAttribute, on platform: String) -> [RegistryDateBoardRow] {");
  lines.push("    dateBoardRows.filter { $0.applies(to: attribute, on: platform) }");
  lines.push("  }");
  lines.push("  /// The date board opens with the start cell focused (`taskDateBoard.openFocus`).");
  lines.push("  /// False: no cell is focused until the first arrow key or the pointer.");
  lines.push(`  static let dateBoardFocusesOnOpen: Bool = ${surfaces.taskDateBoard.openFocus === "currentValue"}`);
  lines.push(`  static let taskDateBoardOverdueLabel: String = ${L(surfaces.taskDateBoard.overdue.label, surfaces.taskDateBoard.overdue, "label")}`);
  lines.push("  /// The watch: a change the server dropped because the task is gone (`watch`).");
  lines.push(`  static let watchTaskGoneLabel: String = ${L(surfaces.watch.taskGone.label, surfaces.watch.taskGone, "label")}`);
  const cal = surfaces.taskDateBoard.rows.find((r) => r.kind === "calendar");
  lines.push("  /// The calendar row when the task has a date past the day strip.");
  lines.push(tmplFn("dateBoardCalendarLabel", tmplKey(cal.valueLabel, cal, "valueLabel")));
  const dlr = surfaces.taskDateBoard.deadlineReason;
  lines.push("  /// The line a When picker shows when a deadline is why the task is on Today (`taskDateBoard.deadlineReason`).");
  lines.push(tmplFn("dateBoardDeadlineReason", tmplKey(dlr.label, dlr, "label")));
  const tmrw = surfaces.taskDateBoard.tomorrow;
  lines.push("  /// The word for the day after today, in date labels.");
  lines.push(`  static let tomorrowLabel: String = ${L(tmrw.label, tmrw, "label")}`);
  const prov = surfaces.taskPage.blocks.find((b) => b.kind === "provenance");
  lines.push("  /// Provenance block (`taskPage.provenance`): the name a task you added shows as,");
  lines.push("  /// the name for an agent row with no `sourceClient`, and the agent glyph.");
  lines.push(`  static let provenanceSelfLabel: String = ${L(prov.selfLabel, prov, "selfLabel")}`);
  lines.push(`  static let provenanceAgentFallbackName: String = ${swiftStr(prov.agentFallbackName)}`);
  lines.push(`  static let provenanceAgentSymbol: String = ${swiftStr(icons.icons[prov.icon].sfSymbol)}`);
  const convoBlock = surfaces.taskPage.blocks.find((b) => b.kind === "conversation");
  lines.push("  /// Agent prompt copy (`taskPage.conversation`, docs/AGENT_PROMPT_SPEC.md).");
  for (const k of ["askKicker", "reviewKicker", "reviewFallback", "acceptedLabel", "recommendedLabel", "submitTitle", "answeredToast", "editTaskTitle", "turnFromOnDevice", "turnFromClaude", "turnFromCloud"]) {
    lines.push(`  static let agentPrompt${k[0].toUpperCase()}${k.slice(1)}: String = ${L(convoBlock[k], convoBlock, k)}`);
  }
  const detailControls = surfaces.taskDetail.controls;
  lines.push("  /// Discuss with no way to answer: no on-device model and no connected Claude (`taskDetail.controls`).");
  lines.push(`  static let conversationConnectFirst: String = ${L(detailControls.conversationConnectFirst, detailControls, "conversationConnectFirst")}`);
  lines.push("  /// Discuss could not read the account to see whether Claude is connected (`taskDetail.controls`).");
  lines.push(`  static let conversationCheckFailed: String = ${L(detailControls.conversationCheckFailed, detailControls, "conversationCheckFailed")}`);
  lines.push("  /// Whose move it is on a task an agent holds (`taskDetail.controls`).");
  for (const k of ["conversationWaiting", "conversationWorking", "conversationStopped", "conversationResolved", "conversationWontDo"]) {
    lines.push(`  static let ${k}: String = ${L(detailControls[k], detailControls, k)}`);
  }
  lines.push(tmplFn("conversationDoneWhen", tmplKey(detailControls.conversationDoneWhen, detailControls, "conversationDoneWhen")));
  lines.push("  /// The weekly fade sweep's copy (`surfaces.json` `fadeSweep`).");
  lines.push(`  static let fadeSweepTitle: String = ${L(surfaces.fadeSweep.title, surfaces.fadeSweep, "title")}`);
  lines.push(`  static let fadeSweepDismissTitle: String = ${L(surfaces.fadeSweep.dismissTitle, surfaces.fadeSweep, "dismissTitle")}`);
  lines.push(`  static let fadeSweepIntro: String = ${L(surfaces.fadeSweep.intro, surfaces.fadeSweep, "intro")}`);
  lines.push(`  static let fadeSweepKeptAllTitle: String = ${L(surfaces.fadeSweep.keptAllTitle, surfaces.fadeSweep, "keptAllTitle")}`);
  lines.push("  /// The sweep's closing line after Let the rest go (#711, a permission line).");
  lines.push(`  static let fadeSweepLetGoTitle: String = ${L(surfaces.fadeSweep.letGoTitle, surfaces.fadeSweep, "letGoTitle")}`);
  lines.push(`  static let fadeSweepEmptyTitle: String = ${L(surfaces.fadeSweep.emptyTitle, surfaces.fadeSweep, "emptyTitle")}`);
  lines.push(`  static let fadeSweepKeptAllDetail: String = ${L(surfaces.fadeSweep.keptAllDetail, surfaces.fadeSweep, "keptAllDetail")}`);
  lines.push(`  static let fadeSweepRemainingOne: String = ${L(surfaces.fadeSweep.remainingOne, surfaces.fadeSweep, "remainingOne")}`);
  lines.push(tmplFn("fadeSweepRemainingOther", tmplKey(surfaces.fadeSweep.remainingOther, surfaces.fadeSweep, "remainingOther")));
  lines.push(`  static let fadeSweepLetRestGoTitle: String = ${L(surfaces.fadeSweep.letRestGoTitle, surfaces.fadeSweep, "letRestGoTitle")}`);
  lines.push(`  static let fadeSweepDoneTitle: String = ${L(surfaces.fadeSweep.doneTitle, surfaces.fadeSweep, "doneTitle")}`);
  const wr = surfaces.weeklyReflection;
  lines.push("  /// Weekly Reflection copy (`surfaces.json` `weeklyReflection`, #56): the two equal labels.");
  lines.push(`  static let weeklyReflectionDoneLabel: String = ${L(wr.doneLabel, wr, "doneLabel")}`);
  lines.push(`  static let weeklyReflectionLetGoLabel: String = ${L(wr.letGoLabel, wr, "letGoLabel")}`);
  lines.push("  /// The line for a `summarizeStats` note (`note.id`, `note.params`), nil for an unknown id.");
  lines.push("  static func weeklyReflectionNote(_ id: String, params: [String: Int]) -> String? {");
  lines.push("    func number(_ key: String) -> String { (params[key] ?? 0).formatted() }");
  lines.push("    switch id {");
  for (const n of wr.notes) {
    const names = L10N.placeholdersOf(n.text);
    if (names.length === 0) {
      lines.push(`    case ${swiftStr(n.id)}: return ${L(n.text, n, "text")}`);
    } else {
      const t = L10N.swiftTemplate(BY_KEY, tmplKey(n.text, n, "text"));
      const locals = [...new Set(names)].map((x) => `let ${x} = number(${swiftStr(x)})`).join("; ");
      lines.push(`    case ${swiftStr(n.id)}: ${locals}; return ${t.body}`);
    }
  }
  lines.push("    default: return nil");
  lines.push("    }");
  lines.push("  }");
  lines.push("  /// Settings ▸ Privacy & Data: the Clear reflection stats row and its failure line (ST3, #818).");
  lines.push(`  static let weeklyReflectionClearTitle: String = ${L(wr.clearTitle, wr, "clearTitle")}`);
  lines.push(`  static let weeklyReflectionClearFailed: String = ${L(wr.clearFailed, wr, "clearFailed")}`);
  // Logbook Rhythm (`surfaces.json` `logbookRhythm`, ST3 #818,
  // docs/USER_STATS_SPEC.md §6.2): one constant per string, a function per
  // template, and each series' fruit accent with the side it draws.
  const lr = surfaces.logbookRhythm;
  const cap = (x) => x[0].toUpperCase() + x.slice(1);
  lines.push("  /// Logbook Rhythm copy (`surfaces.json` `logbookRhythm`, ST3 #818).");
  for (const [group, obj] of [["", lr], ["foundations", lr.foundations], ["recentWeeks", lr.recentWeeks], ["details", lr.details]]) {
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v !== "string" || ["id", "featureId", "description"].includes(k)) continue;
      const name = `logbookRhythm${group ? cap(group) : ""}${cap(k)}`;
      if (L10N.placeholdersOf(v).length > 0) lines.push(tmplFn(name, tmplKey(v, obj, k)));
      else lines.push(`  static let ${name}: String = ${L(v, obj, k)}`);
    }
  }
  lines.push("  /// Each Recent weeks series' fruit accent (`tokens.json` `fruitAccents`) by metric,");
  lines.push("  /// and which side of the fruit (`light` / `dark`) it draws in each appearance.");
  lines.push(`  static let logbookRhythmMarkFruit: [String: String] = [${lr.marks.map((m) => `${swiftStr(m.metric)}: ${swiftStr(m.fruit)}`).join(", ")}]`);
  lines.push(`  static let logbookRhythmMarkLightVariant: [String: String] = [${lr.marks.map((m) => `${swiftStr(m.metric)}: ${swiftStr(m.lightVariant)}`).join(", ")}]`);
  lines.push(`  static let logbookRhythmMarkDarkVariant: [String: String] = [${lr.marks.map((m) => `${swiftStr(m.metric)}: ${swiftStr(m.darkVariant)}`).join(", ")}]`);
  const qf = surfaces.quickFind;
  lines.push("  /// Quick Find copy (`surfaces.json` `quickFind`).");
  lines.push(`  static let quickFindPlaceholder: String = ${L(qf.placeholder, qf, "placeholder")}`);
  lines.push(`  static let quickFindCommandPlaceholder: String = ${L(qf.commandPlaceholder, qf, "commandPlaceholder")}`);
  lines.push(`  static let quickFindEmptyTitle: String = ${L(qf.emptyState.title, qf.emptyState, "title")}`);
  lines.push(`  static let quickFindEmptyDetail: String = ${L(qf.emptyState.detail, qf.emptyState, "detail")}`);
  lines.push(`  static let quickFindCompletedLabel: String = ${L(qf.completed.label, qf.completed, "label")}`);
  const missedRepeat = surfaces.missedRepeat;
  lines.push(`  static let missedRepeatLabel: String = ${L(missedRepeat.label, missedRepeat, "label")}`);
  lines.push("  static let missedRepeatOptions: [String: String] = [");
  for (const option of missedRepeat.options) {
    lines.push(`    ${swiftStr(option.id)}: ${L(option.title, option, "title")},`);
  }
  lines.push("  ]");
  const checklist = surfaces.checklistProjects;
  // A Checklist is the standard project list (#860): Apple reads only the
  // copy of its three differences (check, Checked, add-field suggestions).
  // `check` / `uncheck` name the toggle and its undo step for a Checklist
  // item, where other rows say Complete (#1061).
  for (const field of ["addItem", "onList", "checked", "check", "uncheck"]) {
    const swiftName = "checklist" + field[0].toUpperCase() + field.slice(1);
    lines.push(`  static let ${swiftName}: String = ${L(checklist[field], checklist, field)}`);
  }
  lines.push("  /// The last add-field suggestion: Add \"<typed text>\" (docs/PROJECT_CHECKLIST_SPEC.md).");
  lines.push(tmplFn("checklistAddTyped", tmplKey(checklist.addTyped, checklist, "addTyped")));
  lines.push(`  static let checklistProjectType: String = ${L(checklist.projectType, checklist, "projectType")}`);
  lines.push(`  static let standardProjectTitle: String = ${L(checklist.project, checklist, "project")}`);
  lines.push(`  static let checklistProjectTitle: String = ${L(checklist.checklist, checklist, "checklist")}`);
  lines.push("  /// The heading title for a core grocery group key (`checklistProjects.groups`), nil for an unknown key.");
  lines.push("  static func checklistGroupTitle(_ key: String) -> String? {");
  lines.push("    switch key {");
  for (const [key, title] of Object.entries(checklist.groups)) {
    lines.push(`    case ${swiftStr(key)}: return ${L(title, checklist.groups, key)}`);
  }
  lines.push("    default: return nil");
  lines.push("    }");
  lines.push("  }");
  const ls = surfaces.listSort;
  lines.push("  /// Sort By copy (`surfaces.json` `listSort`, docs/LIST_SORT_SPEC.md).");
  lines.push(`  static let listSortMenuTitle: String = ${L(ls.menuTitle, ls, "menuTitle")}`);
  lines.push(`  static let listSortSymbol: String = ${swiftStr(icons.icons[ls.icon].sfSymbol)}`);
  lines.push("  /// \"Sorted by {sort}\": the list header line when the sort is not Manual.");
  lines.push(tmplFn("listSortSortedBy", tmplKey(ls.sortedBy, ls, "sortedBy")));
  const placesLabels = surfaces.prompts.placesScreen.labels;
  const projectsHeadingEntry = placesLabels.find((x) => x.id === "areaProjectsHeading");
  const tasksHeadingEntry = placesLabels.find((x) => x.id === "tasksHeading");
  const sectionsHeadingEntry = placesLabels.find((x) => x.id === "sectionsHeading");
  const noSectionEntry = placesLabels.find((x) => x.id === "noSection");
  lines.push(`  static let projectsHeading: String = ${L(projectsHeadingEntry.label, projectsHeadingEntry, "label")}`);
  lines.push(`  static let tasksHeading: String = ${L(tasksHeadingEntry.label, tasksHeadingEntry, "label")}`);
  lines.push(`  static let sectionsHeading: String = ${L(sectionsHeadingEntry.label, sectionsHeadingEntry, "label")}`);
  lines.push(`  static let noSectionLabel: String = ${L(noSectionEntry.label, noSectionEntry, "label")}`);
  lines.push(tmplFn("taskSelectionCount", tmplKey(surfaces.taskSelection.format, surfaces.taskSelection, "format")));
  lines.push("  /// The block of `kind`. Each kind appears exactly once (the generator checks it).");
  lines.push("  static func taskPageBlock(_ kind: RegistryTaskPageBlockKind) -> RegistryTaskPageBlock {");
  lines.push("    guard let b = taskPageBlocks.first(where: { $0.kind == kind }) else { preconditionFailure(\"no task page block \\(kind)\") }");
  lines.push("    return b");
  lines.push("  }");
  lines.push("}");
  lines.push("");
  lines.push("/// The attributes that the date board edits.");
  lines.push("enum RegistryDateBoardAttribute: String, Sendable, Hashable {");
  for (const a of DATE_BOARD_ATTRIBUTES) lines.push(`  case ${a}`);
  lines.push("}");
  lines.push("");
  lines.push("/// The closed set of date board rows. Each platform writes one handler per kind.");
  lines.push("enum RegistryDateBoardRowKind: String, Sendable, Hashable {");
  for (const k of DATE_BOARD_ROW_KINDS) lines.push(`  case ${k}`);
  lines.push("}");
  lines.push("");
  lines.push("/// The date board's row groups, in order. The day strip opens `pick`; a divider separates groups.");
  lines.push("enum RegistryDateBoardGroup: String, Sendable, Hashable {");
  for (const g of DATE_BOARD_GROUPS) lines.push(`  case ${g}`);
  lines.push("}");
  lines.push("");
  lines.push("/// One row under the date board's day strip (`surfaces.json` `taskDateBoard.rows`).");
  lines.push("struct RegistryDateBoardRow: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  let kind: RegistryDateBoardRowKind");
  lines.push("  let group: RegistryDateBoardGroup");
  lines.push("  let label: String");
  lines.push("  /// Attribute → label that replaces `label` in that attribute's picker.");
  lines.push("  let attributeLabels: [RegistryDateBoardAttribute: String]");
  lines.push("  let sfSymbol: String");
  lines.push("  let attributes: [RegistryDateBoardAttribute]");
  lines.push("  let featureId: String");
  lines.push("  func label(for attribute: RegistryDateBoardAttribute) -> String { attributeLabels[attribute] ?? label }");
  lines.push("  /// The row shows in `attribute`'s picker on `platform` when its capability ships there (ADR 0015).");
  lines.push("  func applies(to attribute: RegistryDateBoardAttribute, on platform: String) -> Bool {");
  lines.push("    attributes.contains(attribute) && RegistryCapabilities.isAvailable(featureId, on: platform)");
  lines.push("  }");
  lines.push("}");
  lines.push("");
  lines.push("/// The closed set of task page block kinds (ADR 0029). Each platform writes one renderer per kind.");
  lines.push("enum RegistryTaskPageBlockKind: String, Sendable, Hashable, CaseIterable {");
  for (const k of TASK_PAGE_BLOCK_KINDS) lines.push(`  case ${k}`);
  lines.push("}");
  lines.push("");
  lines.push("/// Where a task page block shows: `inline` (the quick edit in the row), `page` (the full task page), or `review` (the page of a task waiting for the user to accept it).");
  lines.push("enum RegistryTaskPageDepth: String, Sendable, Hashable {");
  for (const d of TASK_PAGE_DEPTHS) lines.push(`  case ${d}`);
  lines.push("}");
  lines.push("");
  lines.push("/// One block of the task page (`surfaces.json` `taskPage.blocks`). `label` is the");
  lines.push("/// section heading (its own, or its attribute's); nil for header, notes and attributes.");
  lines.push("struct RegistryTaskPageBlock: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  let kind: RegistryTaskPageBlockKind");
  lines.push("  let depths: [RegistryTaskPageDepth]");
  lines.push("  let label: String?");
  lines.push("  let attributeId: RegistryTaskAttributeID?");
  lines.push("  let featureId: String");
  lines.push("  let editOnly: Bool");
  lines.push("  /// At the inline depth, the block shows only once the conversation has started.");
  lines.push("  let inlineWhenStarted: Bool");
  lines.push("  /// At the inline depth, the block shows only when it has content or the person opened it.");
  lines.push("  let inlineWhenSet: Bool");
  lines.push("  /// At these depths the block comes right after the header.");
  lines.push("  let leadsAt: [RegistryTaskPageDepth]");
  lines.push("  /// The block shows on `platform` when its capability ships there (ADR 0015).");
  lines.push("  func applies(to platform: String) -> Bool { RegistryCapabilities.isAvailable(featureId, on: platform) }");
  lines.push("}");
  lines.push("");
}
