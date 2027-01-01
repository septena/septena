import { assert, stringsOf } from "./lib/common.mjs";
import { BY_KEY, L, swiftCaseName, swiftStr } from "./lib/swift.mjs";
import * as L10N from "./l10n.mjs";

// Project and area notes on the page (docs/PROJECT_NOTES_SPEC.md §6).
// The phone top bar (surfaces.json `topBar`): which buttons each screen shows, in order.
export const TOP_BAR_WHEN = new Set(["always", "pageActions", "openStarred"]);
export const TOP_BAR_SCREENS = ["listsHome", "list"];
export function validateTopBar(surfaces, icons, caps) {
  const t = surfaces.topBar;
  assert(t && t.id === "topBar" && t.featureId in caps.capabilities, "surfaces.json: topBar needs id topBar and a known featureId");
  const items = new Map();
  for (const item of t.items) {
    assert(!items.has(item.button), `surfaces.json: topBar duplicate item ${item.button}`);
    assert(item.icon in icons.icons, `surfaces.json: topBar item ${item.button} unknown icon "${item.icon}"`);
    assert(TOP_BAR_WHEN.has(item.when), `surfaces.json: topBar item ${item.button} unknown when "${item.when}"`);
    items.set(item.button, item);
  }
  assert(t.screens.map((screen) => screen.screen).join() === TOP_BAR_SCREENS.join(), `surfaces.json: topBar screens must be ${TOP_BAR_SCREENS.join(", ")}`);
  for (const screen of t.screens) {
    const placed = [...screen.leading, ...screen.trailing].flat();
    for (const id of placed) assert(items.has(id), `surfaces.json: topBar ${screen.screen} unknown item "${id}"`);
    assert(new Set(placed).size === placed.length, `surfaces.json: topBar ${screen.screen} places an item twice`);
    assert([...screen.leading, ...screen.trailing].every((group) => Array.isArray(group) && group.length > 0), `surfaces.json: topBar ${screen.screen} has an empty group`);
    const search = screen.trailing.find((group) => group.includes("search"));
    assert(search && search.length === 1, `surfaces.json: topBar ${screen.screen}: Search is a trailing group of its own`);
    // The Apple shell draws at most two trailing capsules (SeptenaPage.swift).
    assert(screen.trailing.length <= 2 && screen.leading.length === 1, `surfaces.json: topBar ${screen.screen}: one leading group and at most two trailing groups`);
  }
}

// The avatar fills (#857): the single-color fruit accents, with their check
// ink for the initials and the emoji. Every platform reads this one list.
export function avatarColorList(tokens) {
  return (tokens.fruitAccents ?? [])
    .filter((a) => !a.multicolor)
    .map((a) => ({ id: a.id, name: a.name, light: a.light, dark: a.dark, inkLight: a.checkLight, inkDark: a.checkDark }));
}

// The avatar editor (#857): the kinds, the photo limits and the copy. The
// backend and every client read the same numbers.
export function validateAvatar(surfaces, tokens, caps) {
  const a = surfaces.avatar;
  assert(a && a.featureId in caps.capabilities, "surfaces.json: avatar needs a known featureId");
  assert(JSON.stringify(a.kinds) === JSON.stringify(["photo", "emoji", "initials"]), "surfaces.json: avatar.kinds is photo, emoji, initials");
  for (const k of ["maxPhotoBytes", "photoSize", "maxInitials"]) assert(Number.isInteger(a[k]) && a[k] > 0, `surfaces.json: avatar.${k} is not a positive integer`);
  assert(Array.isArray(a.copy) && a.copy.length > 0, "surfaces.json: avatar.copy is empty");
  const ids = new Set();
  for (const e of a.copy) {
    assert(/^[a-z][A-Za-z]*$/.test(e.id) && !ids.has(e.id), `surfaces.json: avatar.copy id "${e.id}" is not a unique camelCase id`);
    ids.add(e.id);
    assert(typeof e.label === "string" && e.label.length > 0 && !/[–—]/.test(e.label), `surfaces.json: avatar.copy ${e.id} needs a label without dashes`);
  }
  const ac = tokens.avatarColors;
  assert(ac && ac.source === "fruitAccents", "tokens.json: avatarColors.source is fruitAccents (one palette, ADR 0019)");
  const colors = avatarColorList(tokens);
  assert(colors.length >= 5, "tokens.json: the avatar palette needs at least 5 fruit accents without multicolor");
  assert(colors.some((c) => c.id === ac.default), `tokens.json: avatarColors.default "${ac.default}" is not a fruit accent`);
  for (const c of colors) assert(/^[a-z]+$/.test(c.id), `tokens.json: avatar color id "${c.id}" is not a lowercase id`);
  const tc = tokens.tagColors;
  assert(tc && tc.source === "fruitAccents", "tokens.json: tagColors.source is fruitAccents (one palette, ADR 0019)");
  for (const [from, to] of Object.entries(tc.legacy ?? {})) assert(colors.some((c) => c.id === to), `tokens.json: tagColors.legacy ${from} -> "${to}" is not a fruit accent`);
}

export function validatePlaceNotes(surfaces, caps) {
  const t = surfaces.placeNotes;
  assert(t && t.featureId in caps.capabilities, "surfaces.json: placeNotes needs a known featureId");
  assert(Number.isInteger(t.previewLines) && t.previewLines > 0, "surfaces.json: placeNotes.previewLines is not a positive integer");
  for (const key of ["showMore", "showLess", "projectPlaceholder", "areaPlaceholder"]) {
    assert(typeof t[key]?.title === "string" && t[key].title.length > 0, `surfaces.json: placeNotes.${key} needs a title`);
  }
  const p = t.proposal;
  assert(p && typeof p === "object", "surfaces.json: placeNotes.proposal is required");
  for (const key of ["heading", "accept", "reject", "noChanges", "logPreservedHint", "undoAccept", "undoReject"]) {
    assert(typeof p[key]?.title === "string" && p[key].title.length > 0, `surfaces.json: placeNotes.proposal.${key} needs a title`);
  }
  assert(p.heading.title.includes("{agent}"), "surfaces.json: placeNotes.proposal.heading needs {agent}");
}

// Do (docs/DO_SPEC.md §3 to §5): the copy of the screen, the notice and the
// history, and the lengths it offers.
export function validateDoing(surfaces, caps, entities) {
  const d = surfaces.doing;
  assert(d && d.featureId in caps.capabilities, "surfaces.json: doing needs a known featureId");
  assert(d.lengths.length > 0 && d.lengths.every((m) => Number.isInteger(m) && m > 0 && m <= entities.limits.doPlannedMinutesMax), "surfaces.json: doing.lengths are minutes up to doPlannedMinutesMax");
  assert(JSON.stringify(Object.keys(d.exits)) === JSON.stringify(entities.enums.doExit), "surfaces.json: doing.exits has one label per doExit, in order");
  for (const [p, v] of stringsOf(d, "doing")) assert(!/[–—]/.test(v), `surfaces.json: ${p} contains an em or en dash`);
}

// Surface anatomy (#1503): a screen lists its parts by id, and every platform
// tags the draw site of each part (scripts/lint-surface-anatomy.mjs). Returns
// the surfaces that list parts, as { surface: [ids] }.
export function surfaceAnatomies(surfaces) {
  const out = {};
  for (const [key, entry] of Object.entries(surfaces)) {
    const anatomy = entry && typeof entry === "object" && !Array.isArray(entry) ? entry.anatomy : undefined;
    if (anatomy === undefined) continue;
    assert(Array.isArray(anatomy.parts) && anatomy.parts.length > 0, `surfaces.json: ${key}.anatomy.parts is empty`);
    const ids = [];
    for (const part of anatomy.parts) {
      assert(/^[a-z][A-Za-z]*$/.test(part.part ?? ""), `surfaces.json: ${key}.anatomy part "${part.part}" is not a camelCase id`);
      assert(!ids.includes(part.part), `surfaces.json: ${key}.anatomy lists part "${part.part}" twice`);
      assert(typeof part.what === "string" && part.what.length > 0 && !/[–—]/.test(part.what), `surfaces.json: ${key}.anatomy part ${part.part} needs a what without dashes`);
      ids.push(part.part);
    }
    out[key] = ids;
  }
  return out;
}

// References (docs/TASK_REFERENCES_SPEC.md §8): a label and an icon per key
// kind, the fallback for a kind this build does not know, the labels of the
// roles that show one, and the copy of Add Reference.
// The task row anatomy (ADR 0068): the marks inside the checkbox and the
// trailing items in order. Order, form, face, icon and color; never geometry.
export const TASK_ROW_FORMS = new Set(["plain", "pill", "glyph", "button", "tag"]);
export const TASK_ROW_FACES = new Set(["mono", "sans"]);
export function validateTaskRow(surfaces, icons, tokens, caps) {
  const r = surfaces.taskRow;
  assert(r && r.featureId in caps.capabilities, "surfaces.json: taskRow needs a known featureId");
  const marks = r.box?.marks;
  assert(Array.isArray(marks) && marks.length > 0, "surfaces.json: taskRow.box.marks missing");
  assert(Array.isArray(r.trailing) && r.trailing.length > 0, "surfaces.json: taskRow.trailing missing");
  const ids = new Set();
  // The box forms and the unread dot (lint-row-anatomy.mjs checks that every
  // renderer draws each one and nothing else).
  const forms = r.box?.forms;
  assert(Array.isArray(forms) && forms.length > 0, "surfaces.json: taskRow.box.forms missing");
  for (const f of [...forms, r.box?.dot]) {
    assert(f && typeof f.id === "string" && f.id.startsWith("taskRow.box.") && !ids.has(f.id), `surfaces.json: taskRow box form id "${f?.id}" must be unique and start with taskRow.box.`);
    ids.add(f.id);
    assert(typeof f.when === "string" && f.when.length > 0, `surfaces.json: taskRow ${f.id} needs when`);
  }
  const color = (item, k) => {
    if (item[k] === undefined) return;
    assert(typeof tokens.colors?.[item[k]] === "string", `surfaces.json: taskRow ${item.id} ${k} "${item[k]}" is not a tokens.json color`);
  };
  for (const m of marks) {
    assert(typeof m.id === "string" && m.id.startsWith("taskRow.box.") && !ids.has(m.id), `surfaces.json: taskRow box mark id "${m.id}" must be unique and start with taskRow.box.`);
    ids.add(m.id);
    if (m.icon !== undefined) assert(m.icon in icons.icons, `surfaces.json: taskRow ${m.id} unknown icon "${m.icon}"`);
    if (m.boxOpacity !== undefined) assert(typeof m.boxOpacity === "number" && m.boxOpacity > 0 && m.boxOpacity <= 1, `surfaces.json: taskRow ${m.id} boxOpacity must be in (0, 1]`);
    assert(m.icon !== undefined || m.boxOpacity !== undefined, `surfaces.json: taskRow ${m.id} needs an icon or a boxOpacity`);
    color(m, "color");
    if (m.titleTone !== undefined) assert(m.titleTone === "secondary", `surfaces.json: taskRow ${m.id} titleTone must be "secondary"`);
    if (m.opacity !== undefined) assert(typeof m.opacity === "number" && m.opacity > 0 && m.opacity <= 1, `surfaces.json: taskRow ${m.id} opacity must be in (0, 1]`);
    assert(typeof m.when === "string" && m.when.length > 0, `surfaces.json: taskRow ${m.id} needs when`);
  }
  assert(Array.isArray(r.titleEnd), "surfaces.json: taskRow.titleEnd missing");
  for (const t of r.titleEnd) assert(t.form === "glyph", `surfaces.json: taskRow ${t.id} sits after the title and must be a glyph`);
  for (const t of [...r.titleEnd, ...r.trailing]) {
    assert(typeof t.id === "string" && t.id.startsWith("taskRow.") && !ids.has(t.id), `surfaces.json: taskRow item id "${t.id}" must be unique and start with taskRow.`);
    ids.add(t.id);
    assert(TASK_ROW_FORMS.has(t.form), `surfaces.json: taskRow ${t.id} unknown form "${t.form}"`);
    assert(TASK_ROW_FACES.has(t.face), `surfaces.json: taskRow ${t.id} unknown face "${t.face}"`);
    if (t.icon !== undefined) assert(t.icon in icons.icons, `surfaces.json: taskRow ${t.id} unknown icon "${t.icon}"`);
    color(t, "color");
    color(t, "alertColor");
    assert(typeof t.when === "string" && t.when.length > 0, `surfaces.json: taskRow ${t.id} needs when`);
  }
}

// The Review row (docs/REVIEW_SPEC.md §2): one age format per Review group but Faded.
export function validateReviewRow(surfaces, dests, caps) {
  const r = surfaces.reviewRow;
  assert(r && r.featureId in caps.capabilities, "surfaces.json: reviewRow needs a known featureId");
  assert(Number.isInteger(r.contextMaxLines) && r.contextMaxLines > 0, "surfaces.json: reviewRow.contextMaxLines is not a positive integer");
  const review = dests.destinations.find((d) => d.id === "review");
  // Faded draws its own row.
  const groups = (review?.groups ?? []).map((g) => g.id).filter((id) => id !== "faded");
  for (const id of groups) {
    const f = r.age?.[id]?.format;
    assert(typeof f === "string" && f.includes("{ago}"), `surfaces.json: reviewRow.age.${id}.format needs {ago}`);
  }
  for (const id of Object.keys(r.age ?? {})) assert(groups.includes(id), `surfaces.json: reviewRow.age.${id} is not a Review group`);
  const previewLabel = r.imagePreview?.accessibilityLabel?.format;
  assert(typeof previewLabel === "string" && previewLabel.includes("{name}"), "surfaces.json: reviewRow.imagePreview.accessibilityLabel.format needs {name}");
  for (const [p, v] of stringsOf(r, "reviewRow")) assert(!/[–—]/.test(v), `surfaces.json: ${p} contains an em or en dash`);

  const tc = surfaces.todayCallsBand;
  if (tc) {
    assert(tc.featureId in caps.capabilities, "surfaces.json: todayCallsBand needs a known featureId");
    assert(Number.isInteger(tc.maxRows) && tc.maxRows > 0, "surfaces.json: todayCallsBand.maxRows is not a positive integer");
    assert(typeof tc.title === "string" && tc.title.length > 0, "surfaces.json: todayCallsBand.title is required");
    assert(typeof tc.openReview?.label === "string" && tc.openReview.label.length > 0, "surfaces.json: todayCallsBand.openReview.label is required");
    assert(typeof tc.overflow?.format === "string" && tc.overflow.format.includes("{count}"), "surfaces.json: todayCallsBand.overflow.format needs {count}");
    for (const [p, v] of stringsOf(tc, "todayCallsBand")) assert(!/[–—]/.test(v), `surfaces.json: ${p} contains an em or en dash`);
  }
}

// Waiting (docs/REVIEW_SPEC.md §6): the row label, the sheet copy and the
// check-back date the sheet offers.
export function validateWaiting(surfaces, caps) {
  const w = surfaces.waiting;
  assert(w && w.featureId in caps.capabilities, "surfaces.json: waiting needs a known featureId");
  assert(typeof w.label?.format === "string" && w.label.format.includes("{name}"), "surfaces.json: waiting.label.format needs {name}");
  for (const [f, v] of [["title", w.sheet?.title], ["placeholder", w.sheet?.placeholder], ["confirmTitle", w.sheet?.confirmTitle],
    ["checkBack.title", w.sheet?.checkBack?.title], ["noCheckBack.title", w.sheet?.noCheckBack?.title]]) {
    assert(typeof v === "string" && v.length > 0, `surfaces.json: waiting.sheet.${f} is missing`);
  }
  assert(Number.isInteger(w.defaultCheckBackDays) && w.defaultCheckBackDays > 0, "surfaces.json: waiting.defaultCheckBackDays is not a positive integer");
  for (const [p, v] of stringsOf(w, "waiting")) assert(!/[–—]/.test(v), `surfaces.json: ${p} contains an em or en dash`);
}

export function validateTaskReferences(surfaces, icons, caps, entities) {
  const t = surfaces.taskReferences;
  assert(t && t.featureId in caps.capabilities, "surfaces.json: taskReferences needs a known featureId");
  for (const [kind, k] of [...Object.entries(t.kinds), ["otherKind", t.otherKind]]) {
    assert(/^[a-z][a-z0-9_-]*$/i.test(kind), `surfaces.json: taskReferences kind "${kind}" is not a kind`);
    assert(typeof k.label === "string" && k.label.length > 0, `surfaces.json: taskReferences ${kind} needs a label`);
    assert(k.icon in icons.icons, `surfaces.json: taskReferences ${kind} unknown icon "${k.icon}"`);
  }
  for (const [role, r] of Object.entries(t.roles)) {
    assert(entities.enums.taskRefRole.includes(role), `surfaces.json: taskReferences unknown role "${role}"`);
    assert(typeof r.label === "string" && r.label.length > 0, `surfaces.json: taskReferences role ${role} needs a label`);
  }
  assert(Number.isInteger(t.add.suggestions.max) && t.add.suggestions.max > 0, "surfaces.json: taskReferences.add.suggestions.max is not a positive integer");
  for (const [p, v] of stringsOf(t, "taskReferences")) assert(!/[–—]/.test(v), `surfaces.json: ${p} contains an em or en dash`);
}

// Siri, Shortcuts and widget App Intents copy and icons (`surfaces.json` `appIntents`, #1607).
export function validateAppIntents(surfaces, icons) {
  const ai = surfaces.appIntents;
  assert(ai && typeof ai === "object", "surfaces.json: appIntents is required");
  for (const section of ["errors", "entities", "fields", "intents", "shortcuts", "dialogs"]) {
    assert(ai[section] && typeof ai[section] === "object" && Object.keys(ai[section]).length > 0, `surfaces.json: appIntents.${section} is required`);
    for (const [k, v] of Object.entries(ai[section])) {
      assert(typeof v === "string" && v.length > 0, `surfaces.json: appIntents.${section}.${k} must be a non-empty string`);
    }
  }
  assert(ai.shortcutPhrases && typeof ai.shortcutPhrases === "object", "surfaces.json: appIntents.shortcutPhrases is required");
  assert(ai.shortcutIcons && typeof ai.shortcutIcons === "object", "surfaces.json: appIntents.shortcutIcons is required");
  for (const [k, phrases] of Object.entries(ai.shortcutPhrases)) {
    assert(Array.isArray(phrases) && phrases.length > 0, `surfaces.json: appIntents.shortcutPhrases.${k} must be a non-empty array`);
    for (const phrase of phrases) {
      assert(typeof phrase === "string" && phrase.includes("{app}"), `surfaces.json: appIntents.shortcutPhrases.${k} phrase "${phrase}" needs {app}`);
    }
    assert(k in ai.shortcutIcons, `surfaces.json: appIntents.shortcutIcons missing "${k}"`);
  }
  for (const [k, iconId] of Object.entries(ai.shortcutIcons)) {
    assert(iconId in icons.icons, `surfaces.json: appIntents.shortcutIcons.${k} unknown icon "${iconId}"`);
  }
  for (const [p, v] of stringsOf(ai, "appIntents")) assert(!/[–—]/.test(v), `surfaces.json: ${p} contains an em or en dash`);
}

// The date board (docs/TASK_ROW_MENU_SPEC.md): the rows under the day strip of
// the When and Deadline pickers, from a closed set of kinds in one order. Each
// row names its group; a group is contiguous and the groups keep the order of
// `groups`. Platforms draw one divider where the group changes, and the day
// strip opens the first group.
export function checkTaskDateBoard({ surfaces, icons, caps, actions }) {
  const rows = surfaces.taskDateBoard?.rows ?? [];
  const groups = surfaces.taskDateBoard?.groups ?? [];
  assert(groups.length === DATE_BOARD_GROUPS.length && groups.every((g, i) => g === DATE_BOARD_GROUPS[i]), `surfaces.json: taskDateBoard.groups must be ${JSON.stringify(DATE_BOARD_GROUPS)}`);
  assert(typeof surfaces.taskDateBoard?.tomorrow?.label === "string", "surfaces.json: taskDateBoard.tomorrow.label is missing");
  assert(DATE_BOARD_OPEN_FOCUS.has(surfaces.taskDateBoard?.openFocus), `surfaces.json: taskDateBoard.openFocus must be one of ${JSON.stringify([...DATE_BOARD_OPEN_FOCUS])}`);
  let lastGroup = 0;
  for (const r of rows) {
    const g = groups.indexOf(r.group);
    assert(g >= 0, `surfaces.json: taskDateBoard row ${r.id} unknown group "${r.group}"`);
    assert(g >= lastGroup, `surfaces.json: taskDateBoard row ${r.id} breaks the group order (groups are contiguous, in taskDateBoard.groups order)`);
    lastGroup = g;
  }
  const attrIds = new Set(surfaces.taskAttributes.map((a) => a.id));
  for (const kind of DATE_BOARD_ROW_KINDS) {
    assert(rows.filter((r) => r.kind === kind).length === 1, `surfaces.json: taskDateBoard needs exactly one "${kind}" row`);
  }
  for (const r of rows) {
    assert(DATE_BOARD_ROW_KINDS.has(r.kind), `surfaces.json: taskDateBoard row ${r.id} unknown kind "${r.kind}"`);
    assert(r.icon in icons.icons, `surfaces.json: taskDateBoard row ${r.id} unknown icon "${r.icon}"`);
    assert(r.featureId in caps.capabilities, `surfaces.json: taskDateBoard row ${r.id} unknown featureId "${r.featureId}"`);
    assert((typeof r.label === "string") !== (r.action in actions.actions), `surfaces.json: taskDateBoard row ${r.id} needs a label or a known action`);
    assert(Array.isArray(r.attributes) && r.attributes.length > 0, `surfaces.json: taskDateBoard row ${r.id} needs attributes`);
    for (const a of [...r.attributes, ...(r.attributeLabels ?? []).map((l) => l.attribute)]) {
      assert(DATE_BOARD_ATTRIBUTES.has(a) && attrIds.has(a), `surfaces.json: taskDateBoard row ${r.id} unknown attribute "${a}"`);
    }
  }
}
export const DATE_BOARD_ROW_KINDS = new Set(["calendar", "time", "repeatRule", "clear"]);
export const DATE_BOARD_GROUPS = ["pick", "refine", "remove"];
// Which cell holds keyboard focus when the board opens (#847). "none": no
// cell; the first arrow key focuses the cell that holds the task's value
// (the day, or Pick another date for a date past the strip), else Today.
// "currentValue": that cell from the start. The task's value keeps its
// current-value ground either way.
export const DATE_BOARD_OPEN_FOCUS = new Set(["none", "currentValue"]);
export const DATE_BOARD_ATTRIBUTES = new Set(["when", "deadline"]);

// One picker per attribute (ADR 0029): every popover attribute is opened by
// exactly one action, so the pill, the page row, the context menu, the menu
// bar and the shortcut all reach the same picker.
export function checkOpensAttribute({ actions, surfaces }) {
  const attrById = new Map(surfaces.taskAttributes.map((a) => [a.id, a]));
  const openers = new Map();
  for (const [id, a] of Object.entries(actions.actions)) {
    if (a.opensAttribute === undefined) continue;
    assert(attrById.has(a.opensAttribute), `actions.json: ${id} opensAttribute names unknown attribute "${a.opensAttribute}"`);
    assert(!openers.has(a.opensAttribute), `actions.json: attribute "${a.opensAttribute}" is opened by both ${openers.get(a.opensAttribute)} and ${id}`);
    openers.set(a.opensAttribute, id);
  }
  for (const attr of surfaces.taskAttributes) {
    if (attr.surfaceTier !== "popover") continue;
    assert(openers.has(attr.id), `actions.json: popover attribute "${attr.id}" has no action with opensAttribute (ADR 0029: one picker per attribute)`);
  }
}
export const TASK_PAGE_BLOCK_KINDS = new Set(["header", "notes", "attributes", "checklist", "attachments", "references", "conversation", "provenance", "history"]);
export const TASK_PAGE_DEPTHS = new Set(["inline", "page", "review"]);
export const TASK_ATTRIBUTE_INLINE_TIERS = new Set(["field", "icon", "folded", "more", "page"]);


export function swiftTaskSurfaces(lines, bundle, ctx) {
  const { icons, surfaces } = bundle;
  const { emitIdEnum, tmplKey } = ctx;
  // 8a. References (surfaces.json `taskReferences`)
  const refs = surfaces.taskReferences;
  const refTmpl = (node) => L10N.swiftTemplate(BY_KEY, tmplKey(node.format, node, "format"));
  const refKind = (id, k) => `RegistryTaskReferenceKind(id: ${swiftStr(id)}, label: ${L(k.label, k, "label")}, sfSymbol: ${swiftStr(icons.icons[k.icon].sfSymbol)})`;
  lines.push("/// The label and the symbol of one reference kind (`surfaces.json` `taskReferences.kinds`).");
  lines.push("struct RegistryTaskReferenceKind: Sendable, Hashable {");
  lines.push("  let id: String");
  lines.push("  let label: String");
  lines.push("  let sfSymbol: String");
  lines.push("}");
  lines.push("");
  lines.push("/// Task references (`surfaces.json` `taskReferences`, docs/TASK_REFERENCES_SPEC.md §8).");
  lines.push("enum RegistryTaskReferences {");
  lines.push("  static let kinds: [RegistryTaskReferenceKind] = [");
  for (const [id, k] of Object.entries(refs.kinds)) lines.push(`    ${refKind(id, k)},`);
  lines.push("  ]");
  lines.push("  /// A kind this build does not know.");
  lines.push(`  static let otherKind: RegistryTaskReferenceKind = ${refKind("", refs.otherKind)}`);
  lines.push("  static func kind(_ id: String) -> RegistryTaskReferenceKind { kinds.first { $0.id == id } ?? otherKind }");
  lines.push("  /// The label of a role that shows one, by role.");
  lines.push(`  static let roleLabels: [String: String] = [${Object.entries(refs.roles).map(([id, r]) => `${swiftStr(id)}: ${L(r.label, r, "label")}`).join(", ")}]`);
  for (const [name, node] of [["open", refs.open], ["createdFrom", refs.createdFrom], ["limitReached", refs.add.limitReached], ["suggestion", refs.add.suggestions], ["alsoIn", refs.alsoIn]]) {
    const t = refTmpl(node);
    lines.push(`  static func ${name}(${t.params}) -> String { ${t.body} }`);
  }
  for (const [name, node, field] of [
    ["addPlaceholder", refs.add, "placeholder"], ["addConfirmTitle", refs.add, "confirmTitle"],
    ["offersTitle", refs.add.offers, "title"], ["invalidMessage", refs.add.invalid, "message"],
    ["failedMessage", refs.add.failed, "message"], ["alreadyTaskTitle", refs.alreadyTask, "title"],
  ]) lines.push(`  static let ${name}: String = ${L(node[field], node, field)}`);
  lines.push("  /// The most links of one task's title and notes that show as suggestions.");
  lines.push(`  static let maxSuggestions = ${refs.add.suggestions.max}`);
  lines.push("}");
  lines.push("");

  // 8a. Do (surfaces.json `doing`, docs/DO_SPEC.md)
  const doing = surfaces.doing;
  lines.push("/// Do: one task now (`registry/surfaces.json` `doing`, docs/DO_SPEC.md §3 to §5).");
  lines.push("enum RegistryDoing {");
  lines.push("  /// The lengths offered, in minutes.");
  lines.push(`  static let lengths: [Int] = [${doing.lengths.join(", ")}]`);
  for (const [name, node, field] of [
    ["lastTimeTitle", doing.screen.lastTime, "title"], ["firstStepTitle", doing.screen.firstStep, "title"],
    ["lengthTitle", doing.screen.length, "title"], ["noLengthTitle", doing.screen.length.noneTitle, "title"],
    ["stopNoteTitle", doing.stopNote, "title"], ["stopNoteSaveTitle", doing.stopNote, "confirmTitle"],
    ["stopNoteSkipTitle", doing.stopNote, "dismissTitle"], ["openExitLabel", doing.openExit, "label"],
    ["capturePlaceholder", doing.screen.capture, "placeholder"], ["afterDoneTitle", doing.screen.afterDone, "title"],
    ["afterDoneEmptyTitle", doing.screen.afterDone.empty, "title"],
    ["detailsTitle", doing.screen.details, "title"],
  ]) lines.push(`  static let ${name}: String = ${L(node[field], node, field)}`);
  lines.push("  /// The task page blocks the Details of the Do screen show, in order (`screen.details.blocks`).");
  lines.push(`  static let detailsBlocks: [String] = [${doing.screen.details.blocks.map(swiftStr).join(", ")}]`);
  for (const [name, node] of [
    ["lengthOption", doing.screen.length.option], ["notice", doing.notice], ["stale", doing.stale],
    ["plannedEnd", doing.plannedEnd], ["needsYou", doing.needsYou], ["timesOnThis", doing.screen.count],
  ]) {
    const t = L10N.swiftTemplate(BY_KEY, tmplKey(node.format, node, "format"));
    lines.push(`  static func ${name}(${t.params}) -> String { ${t.body} }`);
  }
  lines.push("  /// The label of an exit (`doExit`) in the history.");
  lines.push(`  static let exitLabels: [String: String] = [${Object.entries(doing.exits).map(([id, e]) => `${swiftStr(id)}: ${L(e.label, e, "label")}`).join(", ")}]`);
  lines.push("}");
  lines.push("");

  // 8a. Waiting (surfaces.json `waiting`, docs/REVIEW_SPEC.md §6)
  const waiting = surfaces.waiting;
  lines.push("/// Waiting on a person (`registry/surfaces.json` `waiting`, docs/REVIEW_SPEC.md §6).");
  lines.push("enum RegistryWaiting {");
  {
    const t = L10N.swiftTemplate(BY_KEY, tmplKey(waiting.label.format, waiting.label, "format"));
    lines.push(`  static func label(${t.params}) -> String { ${t.body} }`);
  }
  for (const [name, node, field] of [
    ["sheetTitle", waiting.sheet, "title"], ["namePlaceholder", waiting.sheet, "placeholder"],
    ["confirmTitle", waiting.sheet, "confirmTitle"], ["checkBackTitle", waiting.sheet.checkBack, "title"],
    ["noCheckBackTitle", waiting.sheet.noCheckBack, "title"],
  ]) lines.push(`  static let ${name}: String = ${L(node[field], node, field)}`);
  lines.push("  /// The check-back date Waiting On… offers, in days from today.");
  lines.push(`  static let defaultCheckBackDays = ${waiting.defaultCheckBackDays}`);
  lines.push("}");
  lines.push("");

  // 8a. The task row anatomy (surfaces.json `taskRow`, ADR 0068)
  const taskRow = surfaces.taskRow;
  const rowColor = (k) => (k === undefined ? "nil" : swiftStr(k));
  emitIdEnum("RegistryTaskRowItemID", "Task row item IDs (`registry/surfaces.json` `taskRow`, ADR 0068).",
    [...taskRow.box.marks, ...taskRow.titleEnd, ...taskRow.trailing].map((t) => t.id));
  lines.push("/// One part of the task row (`registry/surfaces.json` `taskRow`, ADR 0068).");
  lines.push("/// `color`/`alertColor` name tokens.json colors; nil color is the muted text color.");
  lines.push("struct RegistryTaskRowItem: Sendable, Hashable, Identifiable {");
  lines.push("  enum Form: String, Sendable { case plain, pill, glyph, button, tag }");
  lines.push("  enum Face: String, Sendable { case mono, sans }");
  lines.push("  let id: RegistryTaskRowItemID");
  lines.push("  let form: Form");
  lines.push("  let face: Face");
  lines.push("  let sfSymbol: String?");
  lines.push("  let color: String?");
  lines.push("  let alertColor: String?");
  lines.push("  /// Alpha of the item (`opacity`, default 1).");
  lines.push("  let opacity: Double");
  lines.push("  /// A box mark that lowers the title to the secondary text color (`titleTone`).");
  lines.push("  let titleIsSecondary: Bool");
  lines.push("  /// Alpha of the box outline while this box mark shows (`boxOpacity`, default 1).");
  lines.push("  let boxOpacity: Double");
  lines.push("}");
  lines.push("");
  lines.push("/// The task row anatomy (`registry/surfaces.json` `taskRow`, ADR 0068): every row");
  lines.push("/// draws the box marks, the title-end glyphs and the trailing items in this order.");
  lines.push("enum RegistryTaskRow {");
  const rowItem = (t, form, face) => `RegistryTaskRowItem(id: .${swiftCaseName(t.id)}, form: .${form}, face: .${face}, sfSymbol: ${t.icon ? swiftStr(icons.icons[t.icon].sfSymbol) : "nil"}, color: ${rowColor(t.color)}, alertColor: ${rowColor(t.alertColor)}, opacity: ${t.opacity ?? 1}, titleIsSecondary: ${t.titleTone === "secondary"}, boxOpacity: ${t.boxOpacity ?? 1})`;
  lines.push("  static let boxMarks: [RegistryTaskRowItem] = [");
  for (const m of taskRow.box.marks) lines.push(`    ${rowItem(m, "glyph", "sans")},`);
  lines.push("  ]");
  lines.push("  /// Glyphs drawn inline right after the title text, never at the right edge.");
  lines.push("  static let titleEnd: [RegistryTaskRowItem] = [");
  for (const t of taskRow.titleEnd) lines.push(`    ${rowItem(t, t.form, t.face)},`);
  lines.push("  ]");
  lines.push("  static let trailing: [RegistryTaskRowItem] = [");
  for (const t of taskRow.trailing) lines.push(`    ${rowItem(t, t.form, t.face)},`);
  lines.push("  ]");
  lines.push("  /// The item with `id` (a box mark or a trailing item).");
  lines.push("  static func item(_ id: RegistryTaskRowItemID) -> RegistryTaskRowItem {");
  lines.push("    guard let i = (boxMarks + titleEnd + trailing).first(where: { $0.id == id }) else { preconditionFailure(\"unknown task row item \\(id.rawValue)\") }");
  lines.push("    return i");
  lines.push("  }");
  lines.push("}");
  lines.push("");

  // 8a. The Review row (surfaces.json `reviewRow`, docs/REVIEW_SPEC.md §2.1)
  const reviewRow = surfaces.reviewRow;
  lines.push("/// The one Review row (`registry/surfaces.json` `reviewRow`, docs/REVIEW_SPEC.md §2.1).");
  lines.push("enum RegistryReviewRow {");
  lines.push("  /// The context line shows at most this many lines, then truncates.");
  lines.push(`  static let contextMaxLines = ${reviewRow.contextMaxLines}`);
  for (const [key, value] of Object.entries(reviewRow.history)) {
    if (key === "notify") continue; // Android permission request
    lines.push(`  static let history${key[0].toUpperCase()}${key.slice(1)}: String = ${L(value.title, value, "title")}`);
  }
  if (reviewRow.clearState?.title) {
    lines.push(`  static let clearStateTitle: String = ${L(reviewRow.clearState.title, reviewRow.clearState, "title")}`);
  }
  if (reviewRow.turns?.yours?.title) {
    lines.push(`  static let turnYoursTitle: String = ${L(reviewRow.turns.yours.title, reviewRow.turns.yours, "title")}`);
  }
  if (reviewRow.turns?.agent?.title) {
    lines.push(`  static let turnAgentTitle: String = ${L(reviewRow.turns.agent.title, reviewRow.turns.agent, "title")}`);
  }
  if (reviewRow.turns?.others?.title) {
    lines.push(`  static let turnOthersTitle: String = ${L(reviewRow.turns.others.title, reviewRow.turns.others, "title")}`);
  }
  if (reviewRow.queueProgress?.format) {
    lines.push("  /// Queue position indicator (\"1 of 4\") while stepping through Needs you.");
    lines.push(`  static func queueProgress(position: Int, total: Int) -> String { ${L10N.swiftTemplate(BY_KEY, tmplKey(reviewRow.queueProgress.format, reviewRow.queueProgress, "format")).body.replace("position", "String(position)").replace("total", "String(total)")} }`);
  }
  if (reviewRow.imagePreview?.accessibilityLabel?.format) {
    lines.push("  /// Accessibility label for the attached image preview above Accept (#1915).");
    lines.push(`  static func imagePreviewAccessibilityLabel(name: String) -> String { ${L10N.swiftTemplate(BY_KEY, tmplKey(reviewRow.imagePreview.accessibilityLabel.format, reviewRow.imagePreview.accessibilityLabel, "format")).body} }`);
  }
  lines.push("  /// The age on the meta line for a Review group id (\"asked 4 hours ago\"), nil for a group with no age.");
  lines.push("  static func age(group: String, ago: String) -> String? {");
  lines.push("    switch group {");
  for (const [id, node] of Object.entries(reviewRow.age)) {
    lines.push(`    case ${swiftStr(id)}: return ${L10N.swiftTemplate(BY_KEY, tmplKey(node.format, node, "format")).body}`);
  }
  lines.push("    default: return nil");
  lines.push("    }");
  lines.push("  }");
  lines.push("}");
  lines.push("");

  // 8b. Today "Needs your call" band (surfaces.json `todayCallsBand`, docs/TODAY_CALLS_BAND_SPEC.md)
  const todayCallsBand = surfaces.todayCallsBand;
  if (todayCallsBand) {
    lines.push("/// Compact \"Needs your call\" band at the top of Today (`registry/surfaces.json` `todayCallsBand`, docs/TODAY_CALLS_BAND_SPEC.md).");
    lines.push("enum RegistryTodayCallsBand {");
    lines.push(`  static let maxRows = ${todayCallsBand.maxRows}`);
    lines.push(`  static let title: String = ${L(todayCallsBand.title, todayCallsBand, "title")}`);
    lines.push(`  static let openReviewLabel: String = ${L(todayCallsBand.openReview.label, todayCallsBand.openReview, "label")}`);
    lines.push(`  static func overflow(count: Int) -> String { ${L10N.swiftTemplate(BY_KEY, tmplKey(todayCallsBand.overflow.format, todayCallsBand.overflow, "format")).body.replace("count", "String(count)")} }`);
    lines.push("}");
    lines.push("");
  }

  // 8a. Project and area notes (surfaces.json `placeNotes`)
  const placeNotes = surfaces.placeNotes;
  lines.push("/// The notes on a project's or an area's page (`registry/surfaces.json` `placeNotes`).");
  lines.push("enum RegistryPlaceNotes {");
  lines.push("  /// Lines of the folded notes.");
  lines.push(`  static let previewLines = ${placeNotes.previewLines}`);
  for (const key of ["showMore", "showLess", "projectPlaceholder", "areaPlaceholder"]) {
    lines.push(`  static let ${key}${key.endsWith("Placeholder") ? "" : "Title"}: String = ${L(placeNotes[key].title, placeNotes[key], "title")}`);
  }
  const proposal = placeNotes.proposal;
  lines.push(`  static func proposalHeading(agent: String) -> String { ${L10N.swiftTemplate(BY_KEY, tmplKey(proposal.heading.title, proposal.heading, "title")).body} }`);
  for (const [key, swiftName] of [
    ["accept", "proposalAcceptTitle"],
    ["reject", "proposalRejectTitle"],
    ["noChanges", "proposalNoChangesTitle"],
    ["logPreservedHint", "proposalLogPreservedHintTitle"],
    ["undoAccept", "proposalUndoAcceptTitle"],
    ["undoReject", "proposalUndoRejectTitle"],
  ]) {
    lines.push(`  static let ${swiftName}: String = ${L(proposal[key].title, proposal[key], "title")}`);
  }
  lines.push("}");
  lines.push("");

  // 8a. The phone top bar (surfaces.json `topBar`)
  const topBar = surfaces.topBar;
  lines.push("/// A button of the phone top bar (`registry/surfaces.json` `topBar`).");
  lines.push("enum RegistryTopBarItem: String {");
  lines.push(`  case ${topBar.items.map((item) => item.button).join(", ")}`);
  lines.push("}");
  lines.push("");
  lines.push("/// The phone top bar: the buttons each screen shows, in order, as groups (`registry/surfaces.json` `topBar`).");
  lines.push("enum RegistryTopBar {");
  lines.push("  enum Screen { case " + topBar.screens.map((screen) => screen.screen).join(", ") + " }");
  const groups = (list) => `[${list.map((group) => `[${group.map((id) => `.${id}`).join(", ")}]`).join(", ")}]`;
  for (const side of ["leading", "trailing"]) {
    lines.push(`  static func ${side}(_ screen: Screen) -> [[RegistryTopBarItem]] {`);
    lines.push("    switch screen {");
    for (const screen of topBar.screens) lines.push(`    case .${screen.screen}: return ${groups(screen[side])}`);
    lines.push("    }");
    lines.push("  }");
  }
  lines.push("}");
  lines.push("");

  // 8a. Shared projects (surfaces.json `sharing`, docs/PROJECT_SHARING_SPEC.md)
  const sharing = surfaces.sharing;
  lines.push("/// Shared projects (`registry/surfaces.json` `sharing`).");
  lines.push("enum RegistrySharing {");
  lines.push(`  static let title: String = ${L(sharing.title, sharing, "title")}`);
  for (const e of sharing.copy) lines.push(`  static let ${e.id}: String = ${L(e.label, e, "label")}`);
  lines.push("}");
  lines.push("");

  // 8a. The avatar editor (surfaces.json `avatar`, #857)
  const avatar = surfaces.avatar;
  lines.push("/// The avatar editor (`registry/surfaces.json` `avatar`, #857).");
  lines.push("enum RegistryAvatar {");
  lines.push(`  static let title: String = ${L(avatar.title, avatar, "title")}`);
  lines.push(`  static let maxPhotoBytes = ${avatar.maxPhotoBytes}`);
  lines.push(`  static let photoSize = ${avatar.photoSize}`);
  lines.push(`  static let maxInitials = ${avatar.maxInitials}`);
  for (const e of avatar.copy) lines.push(`  static let ${e.id}: String = ${L(e.label, e, "label")}`);
  lines.push("}");
  lines.push("");

  // 8a. Sign-in by device approval (surfaces.json `deviceSignIn`, ADR 0016)
  const deviceSignIn = surfaces.deviceSignIn;
  lines.push("/// Sign-in by device approval (`registry/surfaces.json` `deviceSignIn`).");
  lines.push("enum RegistryDeviceSignIn {");
  lines.push(`  static let title: String = ${L(deviceSignIn.title, deviceSignIn, "title")}`);
  for (const e of deviceSignIn.copy) lines.push(`  static let ${e.id}: String = ${L(e.label, e, "label")}`);
  lines.push("}");
  lines.push("");

  // 8a'. Signing in with another account (surfaces.json `accountSwitch`, #575)
  const accountSwitch = surfaces.accountSwitch;
  lines.push("/// The question before a sign-in replaces another account's tasks (`registry/surfaces.json` `accountSwitch`).");
  lines.push("enum RegistryAccountSwitch {");
  lines.push(`  static let title: String = ${L(accountSwitch.title, accountSwitch, "title")}`);
  for (const e of accountSwitch.copy) lines.push(`  static let ${e.id}: String = ${L(e.label, e, "label")}`);
  lines.push("}");
  lines.push("");

  // 8a''. Contact Support (surfaces.json `support`, ADR 0054)
  const supportCopy = surfaces.support;
  lines.push("/// Contact Support's screen (`registry/surfaces.json` `support`, ADR 0054).");
  lines.push("enum RegistrySupport {");
  lines.push(`  static let title: String = ${L(supportCopy.title, supportCopy, "title")}`);
  for (const e of supportCopy.copy) lines.push(`  static let ${e.id}: String = ${L(e.label, e, "label")}`);
  lines.push("}");
  lines.push("");

  // 8b. Task date, reminder, repeat, move and checklist pickers (`taskDateBoard` + `taskDetail`, #1604)
  const db = surfaces.taskDateBoard;
  const td = surfaces.taskDetail;
  const tdc = td.controls;
  const emitPickerTmpl = (name, obj, field) => {
    const t = L10N.swiftTemplate(BY_KEY, tmplKey(obj[field], obj, field));
    lines.push(`  static func ${name}(${t.params}) -> String { ${t.body} }`);
  };
  lines.push("/// One weekday pill in the Repeat picker (`surfaces.json` `taskDetail.weekdays`).");
  lines.push("struct RegistryRepeatWeekday: Sendable, Hashable {");
  lines.push("  let value: Int");
  lines.push("  let title: String");
  lines.push("  let shortTitle: String");
  lines.push("}");
  lines.push("");
  lines.push("/// One integer-tagged choice in the Repeat picker (`surfaces.json` `taskDetail`).");
  lines.push("struct RegistryLabeledIntOption: Sendable, Hashable {");
  lines.push("  let value: Int");
  lines.push("  let title: String");
  lines.push("}");
  lines.push("");
  lines.push("/// Date, reminder, repeat, move and checklist picker copy (`surfaces.json` `taskDateBoard` & `taskDetail`, #1604).");
  lines.push("enum RegistryTaskPickers {");
  lines.push(`  static let timeLabel: String = ${L(db.time.label, db.time, "label")}`);
  lines.push(`  static let startTimeLabel: String = ${L(db.time.startTimeLabel, db.time, "startTimeLabel")}`);
  lines.push(`  static let clearTimeTitle: String = ${L(db.time.clearTitle, db.time, "clearTitle")}`);
  lines.push(`  static let typedDateHint: String = ${L(db.typed.hint, db.typed, "hint")}`);
  lines.push(`  static let typedDateNoMatch: String = ${L(db.typed.noMatch, db.typed, "noMatch")}`);
  emitPickerTmpl("calendarSetDate", db.calendar, "setFormat");
  lines.push(`  static let reminderTitle: String = ${L(db.reminder.title, db.reminder, "title")}`);
  lines.push(`  static let reminderNotificationsOff: String = ${L(tdc.reminderNotificationsOff, tdc, "reminderNotificationsOff")}`);
  lines.push(`  static let reminderRemindAt: String = ${L(tdc.reminderRemindAt, tdc, "reminderRemindAt")}`);
  lines.push(`  static let reminderTimeZoneOptions: String = ${L(db.reminder.timeZoneOptions, db.reminder, "timeZoneOptions")}`);
  lines.push(`  static let reminderHideTimeZoneOptions: String = ${L(db.reminder.hideTimeZoneOptions, db.reminder, "hideTimeZoneOptions")}`);
  lines.push(`  static let reminderFixedTimeZone: String = ${L(tdc.reminderFixedTimeZone, tdc, "reminderFixedTimeZone")}`);
  lines.push(`  static let reminderFixedTimeZoneDetail: String = ${L(db.reminder.fixedTimeZoneDetail, db.reminder, "fixedTimeZoneDetail")}`);
  lines.push(`  static let reminderFloatingTimeZoneDetail: String = ${L(db.reminder.floatingTimeZoneDetail, db.reminder, "floatingTimeZoneDetail")}`);
  lines.push(`  static let reminderClear: String = ${L(tdc.reminderClear, tdc, "reminderClear")}`);
  lines.push(`  static let reminderCustomLabel: String = ${L(db.reminder.customLabel, db.reminder, "customLabel")}`);
  lines.push(`  static let reminderSet: String = ${L(tdc.reminderSet, tdc, "reminderSet")}`);
  lines.push(`  static let reminderInOneHour: String = ${L(tdc.reminderInOneHour, tdc, "reminderInOneHour")}`);
  lines.push(`  static let reminderTonight: String = ${L(tdc.reminderTonight, tdc, "reminderTonight")}`);
  lines.push(`  static let reminderTomorrow: String = ${L(tdc.reminderTomorrow, tdc, "reminderTomorrow")}`);
  lines.push(`  static let reminderNotificationTitle: String = ${L(tdc.reminderNotificationTitle, tdc, "reminderNotificationTitle")}`);
  lines.push(`  static let reminderComplete: String = ${L(tdc.reminderComplete, tdc, "reminderComplete")}`);
  lines.push(`  static let reminderSnooze15m: String = ${L(tdc.reminderSnooze15m, tdc, "reminderSnooze15m")}`);
  lines.push(`  static let reminderSnooze1h: String = ${L(tdc.reminderSnooze1h, tdc, "reminderSnooze1h")}`);
  lines.push(`  static let repeatDaily: String = ${L(db.repeat.daily, db.repeat, "daily")}`);
  lines.push(`  static let repeatWeekdaysChip: String = ${L(db.repeat.weekdaysChip, db.repeat, "weekdaysChip")}`);
  lines.push(`  static let repeatWeekdaysPreset: String = ${L(tdc.weekdays, tdc, "weekdays")}`);
  lines.push(`  static let repeatWeekly: String = ${L(db.repeat.weekly, db.repeat, "weekly")}`);
  lines.push(`  static let repeatMonthly: String = ${L(db.repeat.monthly, db.repeat, "monthly")}`);
  lines.push(`  static let repeatYearly: String = ${L(db.repeat.yearly, db.repeat, "yearly")}`);
  lines.push(`  static let repeatEvery: String = ${L(db.repeat.every, db.repeat, "every")}`);
  lines.push(`  static let repeatEveryA11y: String = ${L(db.repeat.repeatEveryA11y, db.repeat, "repeatEveryA11y")}`);
  lines.push(`  static let repeatUnitLabel: String = ${L(db.repeat.unitLabel, db.repeat, "unitLabel")}`);
  lines.push(`  static let repeatWeekdayLabel: String = ${L(db.repeat.weekdayLabel, db.repeat, "weekdayLabel")}`);
  lines.push(`  static let repeatAfterCompletionOption: String = ${L(db.repeat.afterCompletionOption, db.repeat, "afterCompletionOption")}`);
  lines.push(`  static let repeatOnScheduledDateOption: String = ${L(db.repeat.onScheduledDateOption, db.repeat, "onScheduledDateOption")}`);
  lines.push(`  static let repeatAfterCompletionSentence: String = ${L(db.repeat.afterCompletionSentence, db.repeat, "afterCompletionSentence")}`);
  lines.push(`  static let repeatAfterScheduledSentence: String = ${L(db.repeat.afterScheduledSentence, db.repeat, "afterScheduledSentence")}`);
  lines.push(`  static let repeatAfterCompletionRow: String = ${L(db.repeat.afterCompletionRow, db.repeat, "afterCompletionRow")}`);
  lines.push(`  static let repeatOnScheduledDateRow: String = ${L(db.repeat.onScheduledDateRow, db.repeat, "onScheduledDateRow")}`);
  lines.push(`  static let repeatOnScheduledDateUnavailable: String = ${L(db.repeat.onScheduledDateUnavailable, db.repeat, "onScheduledDateUnavailable")}`);
  lines.push(`  static let repeatCustomOptions: String = ${L(tdc.customOptions, tdc, "customOptions")}`);
  lines.push(`  static let repeatHideCustomOptions: String = ${L(tdc.hideCustomOptions, tdc, "hideCustomOptions")}`);
  lines.push(`  static let repeatMonthlyRuleLabel: String = ${L(tdc.monthlyRule, tdc, "monthlyRule")}`);
  const dayUnit = td.repeatUnits.find((u) => u.value === "day");
  lines.push(`  static let repeatDayLabel: String = ${L(dayUnit.title, dayUnit, "title")}`);
  lines.push(`  static let repeatDayOfMonthLabel: String = ${L(tdc.dayOfMonth, tdc, "dayOfMonth")}`);
  lines.push(`  static let repeatLastDay: String = ${L(tdc.lastDay, tdc, "lastDay")}`);
  lines.push(`  static let repeatOnThe: String = ${L(tdc.onThe, tdc, "onThe")}`);
  lines.push(`  static let repeatOrdinalLabel: String = ${L(tdc.ordinal, tdc, "ordinal")}`);
  lines.push(`  static let repeatNoScheduleForFixed: String = ${L(tdc.noScheduleForFixed, tdc, "noScheduleForFixed")}`);
  lines.push(`  static let repeatDontRepeat: String = ${L(db.repeat.dontRepeat, db.repeat, "dontRepeat")}`);
  lines.push("  static func repeatUnitName(_ unit: String, count: Int) -> String {");
  lines.push("    switch unit {");
  lines.push(`    case "day": return count == 1 ? ${L(db.repeat.unitDayOne, db.repeat, "unitDayOne")} : ${L(db.repeat.unitDayOther, db.repeat, "unitDayOther")}`);
  lines.push(`    case "week": return count == 1 ? ${L(db.repeat.unitWeekOne, db.repeat, "unitWeekOne")} : ${L(db.repeat.unitWeekOther, db.repeat, "unitWeekOther")}`);
  lines.push(`    case "month": return count == 1 ? ${L(db.repeat.unitMonthOne, db.repeat, "unitMonthOne")} : ${L(db.repeat.unitMonthOther, db.repeat, "unitMonthOther")}`);
  lines.push(`    case "year": return count == 1 ? ${L(db.repeat.unitYearOne, db.repeat, "unitYearOne")} : ${L(db.repeat.unitYearOther, db.repeat, "unitYearOther")}`);
  lines.push("    default: return unit");
  lines.push("    }");
  lines.push("  }");
  emitPickerTmpl("repeatNextInline", db.repeat, "nextInlineFormat");
  emitPickerTmpl("repeatNextSentence", db.repeat, "nextSentenceFormat");
  emitPickerTmpl("repeatSummaryCustom", db.repeat, "repeatsFormat");
  emitPickerTmpl("repeatSummaryAfterCompletion", db.repeat, "summaryAfterCompletion");
  emitPickerTmpl("repeatSummaryFixedSchedule", db.repeat, "summaryFixedSchedule");
  emitPickerTmpl("repeatMixedSelectionSummary", db.repeat, "mixedSelectionSummary");
  emitPickerTmpl("repeatAppliesToCount", db.repeat, "appliesToCount");
  lines.push("  static let repeatWeekdays: [RegistryRepeatWeekday] = [");
  for (const w of td.weekdays) {
    lines.push(`    RegistryRepeatWeekday(value: ${w.value}, title: ${L(w.title, w, "title")}, shortTitle: ${swiftStr(w.shortTitle)}),`);
  }
  lines.push("  ]");
  lines.push("  static let repeatCalendarWeekdays: [RegistryLabeledIntOption] = [");
  for (const w of td.calendarWeekdays) {
    lines.push(`    RegistryLabeledIntOption(value: ${w.value}, title: ${L(w.title, w, "title")}),`);
  }
  lines.push("  ]");
  lines.push("  static let repeatOrdinals: [RegistryLabeledIntOption] = [");
  for (const o of td.ordinals) {
    lines.push(`    RegistryLabeledIntOption(value: ${o.value}, title: ${L(o.title, o, "title")}),`);
  }
  lines.push("  ]");
  lines.push("  static func repeatMonthlyRuleTitle(_ value: String) -> String {");
  lines.push("    switch value {");
  for (const m of td.monthlyRules) {
    lines.push(`    case ${swiftStr(m.value)}: return ${L(m.title, m, "title")}`);
  }
  lines.push("    default: return value");
  lines.push("    }");
  lines.push("  }");
  lines.push(`  static let moveSearchPlaceholder: String = ${L(db.move.searchPlaceholder, db.move, "searchPlaceholder")}`);
  emitPickerTmpl("moveBulkTitle", db.move, "bulkTitle");
  lines.push(`  static let checklistItemPlaceholder: String = ${L(td.fields.checklistItem, td.fields, "checklistItem")}`);
  lines.push(`  static let checklistAddStep: String = ${L(db.checklist.addStep, db.checklist, "addStep")}`);
  lines.push(`  static let checklistAddStepA11y: String = ${L(db.checklist.addStepA11y, db.checklist, "addStepA11y")}`);
  lines.push(`  static let checklistDeleteStepA11y: String = ${L(db.checklist.deleteStepA11y, db.checklist, "deleteStepA11y")}`);
  lines.push(`  static let checklistDeleteStepMenu: String = ${L(db.checklist.deleteStepMenu, db.checklist, "deleteStepMenu")}`);
  lines.push(`  static let checklistMoveUp: String = ${L(db.checklist.moveUp, db.checklist, "moveUp")}`);
  lines.push(`  static let checklistMoveDown: String = ${L(db.checklist.moveDown, db.checklist, "moveDown")}`);
  lines.push(`  static let checklistUntitledStep: String = ${L(db.checklist.untitledStep, db.checklist, "untitledStep")}`);
  lines.push(`  static let checklistCheckedState: String = ${L(db.checklist.checkedState, db.checklist, "checkedState")}`);
  lines.push(`  static let checklistUncheckedState: String = ${L(db.checklist.uncheckedState, db.checklist, "uncheckedState")}`);
  emitPickerTmpl("checklistItemA11y", db.checklist, "itemA11y");
  lines.push("}");
  lines.push("");

  // 8c. Tag picker & Manage Tags (`surfaces.json` `taskTagsPicker`, #1604)
  const tp = surfaces.taskTagsPicker;
  lines.push("/// Tag picker and Manage Tags copy (`registry/surfaces.json` `taskTagsPicker`, #1604).");
  lines.push("enum RegistryTagsPicker {");
  for (const field of [
    "filterPlaceholder", "addTitle", "emptyTitle", "emptyDetail", "emptyDetailCompact",
    "manageTitle", "manageTagsTitle", "manageTagsAction", "newTagPlaceholder",
    "manageEmptyDetail", "manageFooter", "renameMenu", "colorMenu", "mergeIntoMenu",
    "deleteTag", "renameTagTitle", "tagNamePlaceholder",
  ]) {
    lines.push(`  static let ${field}: String = ${L(tp[field], tp, field)}`);
  }
  emitPickerTmpl("create", tp, "createFormat");
  emitPickerTmpl("actionsForTag", tp, "actionsForTag");
  lines.push("}");
  lines.push("");

  // 8d. Siri, Shortcuts and widget App Intents (`surfaces.json` `appIntents`, #1607)
  const ai = surfaces.appIntents;
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  lines.push("/// Siri, Shortcuts and widget App Intents copy and icon IDs (`registry/surfaces.json` `appIntents`, #1607).");
  lines.push("enum RegistryAppIntents {");
  for (const [k, v] of Object.entries(ai.errors)) {
    lines.push(`  static let error${cap(k)}: String = ${L(v, ai.errors, k)}`);
  }
  for (const [k, v] of Object.entries(ai.entities)) {
    lines.push(`  static let entity${cap(k)}: String = ${L(v, ai.entities, k)}`);
  }
  for (const [k, v] of Object.entries(ai.fields)) {
    lines.push(`  static let field${cap(k)}: String = ${L(v, ai.fields, k)}`);
  }
  for (const [k, v] of Object.entries(ai.intents)) {
    lines.push(`  static let intent${cap(k)}: String = ${L(v, ai.intents, k)}`);
  }
  for (const [k, v] of Object.entries(ai.shortcuts)) {
    lines.push(`  static let shortcut${cap(k)}: String = ${L(v, ai.shortcuts, k)}`);
  }
  lines.push("  static let shortcutPhrases: [String: [String]] = [");
  for (const [k, phrases] of Object.entries(ai.shortcutPhrases)) {
    lines.push(`    ${swiftStr(k)}: [${phrases.map((p) => swiftStr(p)).join(", ")}],`);
  }
  lines.push("  ]");
  lines.push("  static let shortcutIcons: [String: String] = [");
  for (const [k, iconId] of Object.entries(ai.shortcutIcons)) {
    lines.push(`    ${swiftStr(k)}: ${swiftStr(iconId)},`);
  }
  lines.push("  ]");
  for (const [k, v] of Object.entries(ai.dialogs)) {
    if (L10N.placeholdersOf(v).length > 0) {
      emitPickerTmpl(`dialog${cap(k)}`, ai.dialogs, k);
    } else {
      lines.push(`  static let dialog${cap(k)}: String = ${L(v, ai.dialogs, k)}`);
    }
  }
  lines.push("}");
  lines.push("");

  // 8e. Task list, sidebar, inspector, composer, conversation, undo and a11y chrome (`surfaces.json` `taskChrome`, #1606)
  const tc = surfaces.taskChrome;
  lines.push("/// Task list, sidebar, inspector, composer, conversation, undo and a11y chrome copy (`registry/surfaces.json` `taskChrome`, #1606).");
  lines.push("enum RegistryTaskChrome {");
  for (const [group, obj] of Object.entries(tc)) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) continue;
    for (const [field, val] of Object.entries(obj)) {
      const swiftName = `${group}${cap(field)}`;
      if (typeof val === "string" && L10N.placeholdersOf(val).length === 0) {
        lines.push(`  static let ${swiftName}: String = ${L(val, obj, field)}`);
      } else {
        emitPickerTmpl(swiftName, obj, field);
      }
    }
  }
  lines.push("}");
  lines.push("");
}
