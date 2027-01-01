import { CLEARED_FLOAT_KEYS, CLEARED_INT_KEYS, HAPTIC_EVENTS, HAPTIC_PATTERNS, LEAVE_MOTION_INT_KEYS, REMOTE_MOMENT_FLOAT_KEYS, REMOTE_MOMENT_INT_KEYS, SYMBOL_KINDS, SYMBOL_MOMENTS, TODAY_SETTLE_IN_INT_KEYS } from "../tokens.mjs";
import { assert } from "../lib/common.mjs";
import { SERVER_ONLY } from "../lib/swift.mjs";
import { kotlinConstName, kotlinDouble, kotlinLong, kotlinName, kotlinNullableBoolean, kotlinNullableString, kotlinStr, kotlinTypeName } from "../lib/kotlin.mjs";

export function generateKotlinCore(bundle) {
  const { entities, rules, caps, settings, dests, actions, icons, tokens } = bundle;
  const lines = [
    "// GENERATED FILE — DO NOT EDIT BY HAND.",
    "// Sources: registry/*.json, registry/conformance/*.json",
    "// Regenerate: node scripts/gen-registries.mjs",
    "package app.septena.core.generated",
    "",
    "/** Registry-backed wire constraints shared by every client. */",
    "object RegistryEntityPatterns {",
  ];
  for (const [key, value] of Object.entries(entities.patterns)) {
    lines.push(`    const val ${kotlinName(key)}: String = ${kotlinStr(value)}`);
  }
  lines.push("    val all: Map<String, String> = linkedMapOf(");
  for (const key of Object.keys(entities.patterns)) {
    lines.push(`        ${kotlinStr(key)} to ${kotlinName(key)},`);
  }
  lines.push("    )");
  lines.push("}");
  lines.push("");

  lines.push("/** Limits and enum values come directly from `registry/entities.json`. */");
  lines.push("object RegistryEntityLimits {");
  for (const [key, value] of Object.entries(entities.limits)) {
    lines.push(`    const val ${kotlinConstName(key)}: Long = ${value}L`);
  }
  lines.push("    val all: Map<String, Long> = linkedMapOf(");
  for (const [key, value] of Object.entries(entities.limits)) {
    lines.push(`        ${kotlinStr(key)} to ${kotlinConstName(key)},`);
  }
  lines.push("    )");
  lines.push("}");
  lines.push("");

  lines.push("object RegistryEntityEnums {");
  lines.push("    val all: Map<String, List<String>> = linkedMapOf(");
  for (const [key, values] of Object.entries(entities.enums)) {
    lines.push(`        ${kotlinStr(key)} to listOf(${values.map(kotlinStr).join(", ")}),`);
  }
  lines.push("    )");
  for (const [key, values] of Object.entries(entities.enums)) {
    lines.push(`    object ${kotlinTypeName(key)} {`);
    for (const value of values) {
      lines.push(`        const val ${kotlinConstName(value)}: String = ${kotlinStr(value)}`);
    }
    lines.push("    }");
  }
  lines.push("}");
  lines.push("");
  lines.push("/** Canonical turn field keys shared with the backend. */");
  lines.push("object RegistryTurnFields {");
  lines.push(`    val all: Set<String> = linkedSetOf(${entities.turnFields.map(kotlinStr).join(", ")})`);
  lines.push("}");
  lines.push("");

  const calFields = Object.entries(entities.calendarEvent.fields);
  const ktWireType = (spec) => {
    const base = spec.kind === "bool" ? "Boolean" : spec.kind === "int" ? "Int" : spec.kind === "real" ? "Double" : "String";
    return spec.nullable ? `${base}? = null` : base;
  };
  lines.push("/** Calendar event wire shape shared across clients (`registry/entities.json`, `GET /v1/calendar/events`). */");
  lines.push("data class RegistryCalendarEvent(");
  for (const [fieldName, spec] of calFields) {
    lines.push(`    val ${fieldName}: ${ktWireType(spec)},`);
  }
  lines.push(")");
  lines.push("");
  lines.push("/** Canonical calendar event wire field names (`GET /v1/calendar/events`). */");
  lines.push("object RegistryCalendarEventFields {");
  for (const [fieldName] of calFields) {
    lines.push(`    const val ${kotlinConstName(fieldName)}: String = ${kotlinStr(fieldName)}`);
  }
  lines.push(`    val all: List<String> = listOf(${calFields.map(([f]) => kotlinConstName(f)).join(", ")})`);
  lines.push("}");
  lines.push("");

  const entityNames = Object.keys(entities.entities);
  const deletableNames = entityNames.filter((name) => entities.entities[name].deletable);
  lines.push("data class RegistryColumnSpec(");
  lines.push("    val kind: String,");
  lines.push("    val format: String?,");
  lines.push("    val enumName: String?,");
  lines.push("    val nullable: Boolean?,");
  lines.push("    val min: Double?,");
  lines.push("    val max: Long?,");
  lines.push("    val maxJsonLength: Long?,");
  lines.push("    val defaultJson: String?,");
  lines.push("    val serverOwned: Boolean,");
  lines.push(")");
  lines.push("");
  lines.push("data class RegistryEntitySpec(");
  lines.push("    val table: String,");
  lines.push("    val deletable: Boolean,");
  lines.push("    val requiredOnInsert: Set<String>,");
  lines.push("    val updatable: Set<String>?,");
  lines.push("    val columns: Map<String, RegistryColumnSpec>,");
  lines.push(")");
  lines.push("");

  lines.push("/** Full entity and field contract generated from the canonical registry. */");
  lines.push("object RegistryEntities {");
  lines.push("    val all: Map<String, RegistryEntitySpec> = linkedMapOf(");
  for (const [entityName, entity] of Object.entries(entities.entities)) {
    lines.push(`        ${kotlinStr(entityName)} to RegistryEntitySpec(`);
    lines.push(`            table = ${kotlinStr(entity.table)},`);
    lines.push(`            deletable = ${entity.deletable},`);
    lines.push(`            requiredOnInsert = setOf(${entity.requiredOnInsert.map(kotlinStr).join(", ")}),`);
    lines.push(`            updatable = ${entity.updatable === undefined ? "null" : `setOf(${entity.updatable.map(kotlinStr).join(", ")})`},`);
    lines.push("            columns = linkedMapOf(");
    for (const [columnName, column] of Object.entries(entity.columns)) {
      lines.push(`                ${kotlinStr(columnName)} to RegistryColumnSpec(`);
      lines.push(`                    kind = ${kotlinStr(column.kind)},`);
      lines.push(`                    format = ${kotlinNullableString(column.format)},`);
      lines.push(`                    enumName = ${kotlinNullableString(column.enum)},`);
      lines.push(`                    nullable = ${kotlinNullableBoolean(column.nullable)},`);
      lines.push(`                    min = ${kotlinDouble(column.min)},`);
      lines.push(`                    max = ${kotlinLong(column.max)},`);
      lines.push(`                    maxJsonLength = ${kotlinLong(column.maxJsonLength)},`);
      lines.push(`                    defaultJson = ${column.default === undefined ? "null" : kotlinStr(JSON.stringify(column.default))},`);
      lines.push(`                    serverOwned = ${column.serverOwned === true},`);
      lines.push("                ),");
    }
    lines.push("            ),");
    lines.push("        ),");
  }
  lines.push("    )");
  lines.push("}");
  lines.push("");

  lines.push("/** Generated field keys prevent each client from maintaining its own wire spelling. */");
  lines.push("object RegistryEntityFields {");
  for (const [entityName, entity] of Object.entries(entities.entities)) {
    lines.push(`    object ${kotlinTypeName(entityName)} {`);
    for (const columnName of Object.keys(entity.columns)) {
      lines.push(`        const val ${kotlinConstName(columnName)}: String = ${kotlinStr(columnName)}`);
    }
    lines.push("    }");
  }
  lines.push("}");
  lines.push("");

  lines.push("object RegistryEntityNames {");
  for (const entityName of entityNames) {
    lines.push(`    const val ${kotlinConstName(entityName)}: String = ${kotlinStr(entityName)}`);
  }
  lines.push(`    val all: List<String> = listOf(${entityNames.map(kotlinStr).join(", ")})`);
  lines.push(`    val deletable: Set<String> = setOf(${deletableNames.map(kotlinStr).join(", ")})`);
  lines.push("}");
  lines.push("");

  lines.push("/** Numeric domain constants shared with the backend and Apple clients. */");
  lines.push("object RegistryRules {");
  for (const [key, value] of Object.entries(rules)) {
    if (key === "version" || SERVER_ONLY.has(key)) continue;
    const type = Number.isInteger(value) ? "Long" : "Double";
    const literal = Number.isInteger(value) ? `${value}L` : `${value}`;
    lines.push(`    const val ${kotlinConstName(key)}: ${type} = ${literal}`);
  }
  lines.push("}");
  lines.push("");
  lines.push("/** User stats metric IDs and their surface roles (`registry/stats.json`). The core counts; shells show. */");
  lines.push("object RegistryStats {");
  lines.push(`    val METRIC_IDS: List<String> = listOf(${bundle.stats.metrics.map((m) => kotlinStr(m.id)).join(", ")})`);
  lines.push(`    val METRIC_ROLES: Map<String, String> = mapOf(${bundle.stats.metrics.map((m) => `${kotlinStr(m.id)} to ${kotlinStr(m.role)}`).join(", ")})`);
  lines.push(`    val NOTE_IDS: List<String> = listOf(${bundle.stats.notes.map((n) => kotlinStr(n.id)).join(", ")})`);
  lines.push("}");
  lines.push("");
  {
    const W = bundle.widgets;
    const ktList = (xs) => `listOf(${xs.map(kotlinStr).join(", ")})`;
    const ktOpt = (v) => (v === undefined || v === null ? "null" : kotlinStr(v));
    lines.push("/** A widget kind (`registry/widgets.json` `kinds`). */");
    lines.push("data class RegistryWidgetKind(val id: String, val featureId: String, val appleKind: String, val title: String, val description: String, val options: List<String>)");
    lines.push("/** One value of an enum widget option. */");
    lines.push("data class RegistryWidgetOptionValue(val id: String, val title: String)");
    lines.push("/** A widget option (`registry/widgets.json` `options`). `defaultValue` is the JSON default as text, null for none. */");
    lines.push("data class RegistryWidgetOption(val id: String, val type: String, val title: String, val detail: String?, val defaultValue: String?, val values: List<RegistryWidgetOptionValue>)");
    lines.push("/** A widget row density (`registry/widgets.json` `density`). */");
    lines.push("data class RegistryWidgetDensity(val id: String, val rowSpacing: String, val rows: Map<String, Int>, val rowItems: List<String>)");
    lines.push("/** A widget control (`registry/widgets.json` `controls`). `iconId` is an `icons.json` id. */");
    lines.push("data class RegistryWidgetControl(val id: String, val featureId: String, val title: String, val iconId: String, val action: String)");
    lines.push("");
    lines.push("/** Widgets, controls and their options (`registry/widgets.json`, docs/WIDGETS_V2_SPEC.md, ADR 0073). English copy. Android has no Smart Stack, so relevance is not generated here, and the server alone reads push.coalesceSeconds. The Rust core does not read this file. */");
    lines.push("object RegistryWidgets {");
    lines.push(`    const val MAX_ITEMS_PER_LIST: Long = ${W.maxItemsPerList}L`);
    lines.push(`    const val PUSH_FALLBACK_REFRESH_MINUTES: Long = ${W.push.fallbackRefreshMinutes}L`);
    lines.push(`    const val PUSH_STALE_AFTER_MINUTES: Long = ${W.push.staleAfterMinutes}L`);
    lines.push(`    val LIST_DESTINATIONS: List<String> = ${ktList(W.lists.destinations)}`);
    lines.push(`    val LIST_PLACES: List<String> = ${ktList(W.lists.places)}`);
    lines.push(`    const val DEFAULT_LIST_DESTINATION: String = ${kotlinStr(W.lists.default)}`);
    lines.push("    val KINDS: List<RegistryWidgetKind> = listOf(");
    for (const k of W.kinds) lines.push(`        RegistryWidgetKind(${kotlinStr(k.id)}, ${kotlinStr(k.featureId)}, ${kotlinStr(k.appleKind)}, ${kotlinStr(k.title)}, ${kotlinStr(k.description)}, ${ktList(k.options)}),`);
    lines.push("    )");
    lines.push("    val OPTIONS: List<RegistryWidgetOption> = listOf(");
    for (const o of W.options) lines.push(`        RegistryWidgetOption(${kotlinStr(o.id)}, ${kotlinStr(o.type)}, ${kotlinStr(o.title)}, ${ktOpt(o.detail)}, ${o.default === null ? "null" : kotlinStr(String(o.default))}, listOf(${(o.values ?? []).map((v) => `RegistryWidgetOptionValue(${kotlinStr(v.id)}, ${kotlinStr(v.title)})`).join(", ")})),`);
    lines.push("    )");
    lines.push("    val DENSITIES: List<RegistryWidgetDensity> = listOf(");
    for (const [id, d] of Object.entries(W.density)) lines.push(`        RegistryWidgetDensity(${kotlinStr(id)}, ${kotlinStr(d.rowSpacing)}, mapOf(${Object.entries(d.rows).map(([sz, n]) => `${kotlinStr(sz)} to ${n}`).join(", ")}), ${ktList(d.rowItems)}),`);
    lines.push("    )");
    lines.push("    val CONTROLS: List<RegistryWidgetControl> = listOf(");
    for (const c of W.controls) lines.push(`        RegistryWidgetControl(${kotlinStr(c.id)}, ${kotlinStr(c.featureId)}, ${kotlinStr(c.title)}, ${kotlinStr(c.icon)}, ${kotlinStr(c.action)}),`);
    lines.push("    )");
    lines.push(`    const val COPY_ALL_DONE: String = ${kotlinStr(W.copy.allDone)}`);
    lines.push(`    const val COPY_NOTHING_IN_DO: String = ${kotlinStr(W.copy.nothingInDo)}`);
    lines.push(`    const val COPY_UNLOCK_TO_SEE: String = ${kotlinStr(W.copy.unlockToSee)}`);
    lines.push(`    const val COPY_SIGNED_OUT: String = ${kotlinStr(W.copy.signedOut)}`);
    lines.push(`    val COPY_MORE: Map<String, String> = mapOf("one" to ${kotlinStr(W.copy.more.one)}, "other" to ${kotlinStr(W.copy.more.other)})`);
    lines.push(`    val COPY_REDACTED_TODAY: Map<String, String> = mapOf("one" to ${kotlinStr(W.copy.redactedToday.one)}, "other" to ${kotlinStr(W.copy.redactedToday.other)})`);
    lines.push("}");
    lines.push("");
  }
  const argb = (hex) => `0x${hex.slice(7, 9)}${hex.slice(1, 7)}`;
  lines.push("/** Text tones as ARGB (`registry/tokens.json` `ink`): Compose `onSurface` is primary, `onSurfaceVariant` is secondary. */");
  lines.push("object RegistryInk {");
  // Compose has no tertiary text slot; tertiary is generated only where a shell reads it.
  for (const tone of ["primary", "secondary"]) {
    for (const mode of ["light", "dark"]) {
      lines.push(`    const val ${tone.toUpperCase()}_${mode.toUpperCase()}: Long = ${argb(tokens.ink[tone][mode])}L`);
    }
  }
  lines.push("}");
  lines.push("");
  lines.push("/** Surface tones as ARGB (`registry/tokens.json` `surface`): the Compose color scheme's surfaces, outline and divider. */");
  lines.push("object RegistrySurface {");
  for (const tone of Object.keys(tokens.surface).filter((k) => k !== "description")) {
    for (const mode of ["light", "dark"]) {
      lines.push(`    const val ${tone.toUpperCase()}_${mode.toUpperCase()}: Long = ${argb(tokens.surface[tone][mode])}L`);
    }
  }
  lines.push("}");
  lines.push("");
  lines.push("/** The dashed outline of a proposal box, in dp (`registry/tokens.json` `checkbox`). */");
  lines.push("object RegistryCheckbox {");
  lines.push(`    const val PROPOSAL_DASH: Float = ${Number(tokens.checkbox.proposalDash)}f`);
  lines.push(`    const val PROPOSAL_GAP: Float = ${Number(tokens.checkbox.proposalGap)}f`);
  lines.push("    /** The accept motion: the dashes close into a solid line over this many ms. */");
  lines.push(`    const val ACCEPT_CLOSE_MS: Int = ${tokens.checkbox.acceptCloseMs}`);
  lines.push("    /** The accept motion's cubic Bezier control points. */");
  ["X1", "Y1", "X2", "Y2"].forEach((n, i) => lines.push(`    const val ACCEPT_CLOSE_CURVE_${n}: Float = ${Number(tokens.checkbox.acceptCloseCurve[i])}f`));
  lines.push("}");
  lines.push("");
  lines.push("/** The Move picker's rows, in dp and ms (`registry/tokens.json` `movePicker`, #1665). */");
  lines.push("object RegistryMovePicker {");
  lines.push(`    const val ROW_HEIGHT: Float = ${Number(tokens.movePicker.rowHeight)}f`);
  lines.push(`    const val TOUCH_TARGET: Float = ${Number(tokens.movePicker.touchTarget)}f`);
  lines.push(`    const val SELECTED_HOLD_MS: Long = ${tokens.movePicker.selectedHoldMs}L`);
  lines.push("}");
  lines.push("");
  lines.push("/** The attached image preview above Accept in Review and on the task page, in dp (`registry/tokens.json` `reviewPreview`, #1915). */");
  lines.push("object RegistryReviewPreview {");
  lines.push(`    const val MAX_HEIGHT: Float = ${Number(tokens.reviewPreview.maxHeight)}f`);
  lines.push("}");
  lines.push("");
  lines.push("/** Pointer hover wash: the accent at this opacity (`registry/tokens.json` `selection.pointerHoverAlpha*`, #851). */");
  lines.push("object RegistryPointerHover {");
  lines.push(`    const val ALPHA_LIGHT: Float = ${Number(tokens.selection.pointerHoverAlphaLight)}f`);
  lines.push(`    const val ALPHA_DARK: Float = ${Number(tokens.selection.pointerHoverAlphaDark)}f`);
  lines.push("}");
  lines.push("");
  lines.push("/** The insertion mark: the Magic Plus color at this opacity (`registry/tokens.json` `insertionMark`). */");
  lines.push("object RegistryInsertionMark {");
  lines.push(`    const val ALPHA_LIGHT: Float = ${Number(tokens.insertionMark.alphaLight)}f`);
  lines.push(`    const val ALPHA_DARK: Float = ${Number(tokens.insertionMark.alphaDark)}f`);
  lines.push("}");
  lines.push("");
  lines.push("/** Standard task-completion settle and checkbox motion (`registry/tokens.json` `motion.completion`). */");
  lines.push("object RegistryCompletionMotion {");
  lines.push(`    const val SETTLE_DELAY_MS: Long = ${tokens.motion.completion.settleDelayMs}L`);
  lines.push(`    const val FADE_OUT_MS: Int = ${tokens.motion.completion.fadeOutMs}`);
  lines.push(`    const val CHECK_POP_MS: Int = ${tokens.motion.completion.checkPopMs}`);
  lines.push(`    const val PULSE_RING_MS: Int = ${tokens.motion.completion.pulseRingMs}`);
  for (const [k, name] of [["popFromScale", "POP_FROM_SCALE"], ["popPeakScale", "POP_PEAK_SCALE"], ["markFromScale", "MARK_FROM_SCALE"], ["markPeakScale", "MARK_PEAK_SCALE"], ["ringFromScale", "RING_FROM_SCALE"], ["ringToScale", "RING_TO_SCALE"], ["ringOpacity", "RING_OPACITY"]]) {
    lines.push(`    const val ${name}: Float = ${Number(tokens.motion.completion[k])}f`);
  }
  lines.push("}");
  lines.push("");
  lines.push("/** Task leave motion (`registry/tokens.json` `motion.leave`, docs/TASK_LEAVE_MOTION_SPEC.md). */");
  lines.push("object RegistryLeaveMotion {");
  for (const k of LEAVE_MOTION_INT_KEYS) {
    lines.push(`    const val ${k.replace(/([A-Z])/g, "_$1").toUpperCase()}: Int = ${tokens.motion.leave[k]}`);
  }
  lines.push(`    const val LIFT_SCALE: Float = ${Number(tokens.motion.leave.liftScale)}f`);
  lines.push(`    const val COLLAPSE_OVERLAP: Float = ${Number(tokens.motion.leave.collapseOverlap)}f`);
  lines.push("}");
  lines.push("");
  lines.push("/** Remote moments (`registry/tokens.json` `motion.remoteMoment`, docs/HAPTICS_SPEC.md §3.1). */");
  lines.push("object RegistryRemoteMomentMotion {");
  for (const k of REMOTE_MOMENT_INT_KEYS) lines.push(`    const val ${k.replace(/([A-Z])/g, "_$1").toUpperCase()}: Int = ${tokens.motion.remoteMoment[k]}`);
  for (const k of REMOTE_MOMENT_FLOAT_KEYS) lines.push(`    const val ${k.replace(/([A-Z])/g, "_$1").toUpperCase()}: Float = ${Number(tokens.motion.remoteMoment[k])}f`);
  lines.push("}");
  lines.push("");
  lines.push("/** The once-a-day Today settle-in (`registry/tokens.json` `motion.todaySettleIn`, docs/TODAY_SETTLE_IN_SPEC.md). */");
  lines.push("object RegistryTodaySettleIn {");
  for (const k of TODAY_SETTLE_IN_INT_KEYS) {
    lines.push(`    const val ${k.replace(/([A-Z])/g, "_$1").toUpperCase()}: Int = ${tokens.motion.todaySettleIn[k]}`);
  }
  lines.push("}");
  lines.push("");
  lines.push("/** The day-cleared burst (`registry/tokens.json` `motion.cleared`). */");
  lines.push("object RegistryClearedMotion {");
  const constName = (k) => k.replace(/([A-Z])/g, "_$1").toUpperCase();
  for (const k of CLEARED_INT_KEYS) {
    lines.push(`    const val ${constName(k)}: Int = ${tokens.motion.cleared[k]}`);
  }
  for (const k of CLEARED_FLOAT_KEYS) {
    const name = constName(k);
    lines.push(`    const val ${name}: Float = ${Number(tokens.motion.cleared[k])}f`);
  }
  lines.push("}");
  lines.push("");
  lines.push("/** The Inbox zero header motion (`registry/tokens.json` `motion.inboxZero`). */");
  lines.push("object RegistryInboxZeroMotion {");
  lines.push(`    const val HOLD_MS: Long = ${tokens.motion.inboxZero.holdMs}L`);
  lines.push("}");
  lines.push("");
  lines.push("/** One symbol-motion moment (`registry/tokens.json` `motion.symbols`): the equivalent kind Compose plays and when it plays. */");
  lines.push("data class RegistrySymbolMoment(val id: String, val kind: String, val trigger: String)");
  lines.push("");
  lines.push("/** Symbol motion (`registry/tokens.json` `motion.symbols`, docs/DesignSpec.md section 9): one effect per meaning. */");
  lines.push("object RegistrySymbolMotion {");
  for (const id of SYMBOL_MOMENTS) {
    const m = tokens.motion.symbols.moments[id];
    lines.push(`    val ${constName(id)}: RegistrySymbolMoment = RegistrySymbolMoment(${JSON.stringify(id)}, ${JSON.stringify(m.kind)}, ${JSON.stringify(m.trigger)})`);
  }
  for (const [kind, keys] of Object.entries(SYMBOL_KINDS)) {
    for (const k of keys) {
      const v = tokens.motion.symbols.kinds[kind][k];
      const name = `${constName(kind)}_${constName(k)}`;
      lines.push(k === "durationMs" ? `    const val ${name}: Int = ${v}` : `    const val ${name}: Float = ${Number(v)}f`);
    }
  }
  lines.push("}");
  lines.push("");
  lines.push("/** One haptic beat (`registry/tokens.json` `haptics.patterns`): a continuous beat lasts durationMs. */");
  lines.push("data class RegistryHapticBeat(val continuous: Boolean, val atMs: Int, val durationMs: Int, val intensity: Float, val sharpness: Float)");
  lines.push("");
  lines.push("/** A composed haptic and the event a device without composed haptics plays instead. */");
  lines.push("data class RegistryHapticPattern(val beats: List<RegistryHapticBeat>, val fallback: String)");
  lines.push("");
  lines.push("/** The haptic vocabulary (`registry/tokens.json` `haptics`, docs/HAPTICS_SPEC.md). */");
  lines.push("object RegistryHaptics {");
  lines.push("    /** Event id to the HapticFeedbackConstants name that plays it. */");
  lines.push("    val EVENT_FEEDBACK: Map<String, String> = mapOf(");
  for (const id of HAPTIC_EVENTS) lines.push(`        ${JSON.stringify(id)} to ${JSON.stringify(tokens.haptics.events[id].android)},`);
  lines.push("    )");
  for (const id of HAPTIC_EVENTS) lines.push(`    const val ${id.toUpperCase()}: String = ${JSON.stringify(id)}`);
  for (const id of HAPTIC_PATTERNS) {
    const pt = tokens.haptics.patterns[id];
    const name = id.replace(/([A-Z])/g, "_$1").toUpperCase();
    lines.push(`    val ${name}: RegistryHapticPattern = RegistryHapticPattern(listOf(`);
    for (const b of pt.beats) lines.push(`        RegistryHapticBeat(${b.kind === "continuous"}, ${b.atMs}, ${b.durationMs ?? 0}, ${b.intensity}f, ${b.sharpness}f),`);
    lines.push(`    ), ${JSON.stringify(pt.fallback)})`);
  }
  lines.push("}");
  lines.push("");

  const emitIdObject = (objectName, ids) => {
    lines.push(`/** Stable IDs generated from the canonical registry: ${objectName}. */`);
    lines.push(`object ${objectName} {`);
    const seen = new Set();
    for (const id of ids) {
      const constant = kotlinConstName(id);
      assert(!seen.has(constant), `${objectName}: IDs collide after Kotlin constant conversion at ${id}`);
      seen.add(constant);
      lines.push(`    const val ${constant}: String = ${kotlinStr(id)}`);
    }
    lines.push("}");
    lines.push("");
  };

  emitIdObject("RegistrySettingKeys", Object.keys(settings.keys));
  lines.push("object RegistryLinks {");
  lines.push("    /** The help center (`settings.json` `helpURL`). */");
  lines.push(`    const val HELP: String = ${JSON.stringify(settings.helpURL)}`);
  lines.push("    /** The public version history (`settings.json` `changelogURL`). */");
  lines.push(`    const val CHANGELOG: String = ${JSON.stringify(settings.changelogURL)}`);
  lines.push("    /** The community forum, GitHub Discussions (`settings.json` `communityURL`). */");
  lines.push(`    const val COMMUNITY: String = ${JSON.stringify(settings.communityURL)}`);
  lines.push("    /** The public source repository (`settings.json` `sourceURL`). */");
  lines.push(`    const val SOURCE: String = ${JSON.stringify(settings.sourceURL)}`);
  lines.push("}");
  lines.push("");
  emitIdObject("RegistryDestinationIds", dests.destinations.map((destination) => destination.id));
  emitIdObject("RegistryActionIds", Object.keys(actions.actions));
  emitIdObject("RegistryCapabilityIds", Object.keys(caps.capabilities));
  emitIdObject("RegistryIconIds", Object.keys(icons.icons));
  lines.push("/** A connected agent's mark (`icons.json` `agentLogos`): one even-odd path on a 24 by 24 grid. */");
  lines.push("data class RegistryAgentLogo(val id: String, val name: String, val match: List<String>, val path: String)");
  lines.push("");
  lines.push("object RegistryAgentLogos {");
  lines.push("    val LOGOS: List<RegistryAgentLogo> = listOf(");
  for (const logo of icons.agentLogos.logos) {
    lines.push(`        RegistryAgentLogo(${kotlinStr(logo.id)}, ${kotlinStr(logo.name)}, listOf(${logo.match.map(kotlinStr).join(", ")}), ${kotlinStr(logo.path)}),`);
  }
  lines.push("    )");
  const kfb = icons.agentLogos.fallback;
  lines.push("    /** The mark for a client no logo matches: the letters AI in a rounded square. */");
  lines.push(`    val FALLBACK: RegistryAgentLogo = RegistryAgentLogo(${kotlinStr(kfb.id)}, ${kotlinStr(kfb.name)}, emptyList(), ${kotlinStr(kfb.path)})`);
  lines.push("    /** The first logo with a match term inside the client name, else [FALLBACK]. */");
  lines.push("    fun markFor(clientName: String): RegistryAgentLogo {");
  lines.push("        val name = clientName.lowercase()");
  lines.push("        return LOGOS.firstOrNull { logo -> logo.match.any { name.contains(it) } } ?: FALLBACK");
  lines.push("    }");
  lines.push("    /** The logo with this id (a connect choice's `logo`), else [FALLBACK]. */");
  lines.push("    fun byId(id: String?): RegistryAgentLogo = LOGOS.firstOrNull { it.id == id } ?: FALLBACK");
  lines.push("}");
  lines.push("");
  lines.push("/** A signed-in device's mark (`icons.json` `deviceLogos`): one even-odd path on a 24 by 24 grid. */");
  lines.push("data class RegistryDeviceLogo(val id: String, val name: String, val match: List<String>, val path: String)");
  lines.push("");
  lines.push("object RegistryDeviceLogos {");
  lines.push("    val LOGOS: List<RegistryDeviceLogo> = listOf(");
  for (const logo of icons.deviceLogos.logos) {
    lines.push(`        RegistryDeviceLogo(${kotlinStr(logo.id)}, ${kotlinStr(logo.name)}, listOf(${logo.match.map(kotlinStr).join(", ")}), ${kotlinStr(logo.path)}),`);
  }
  lines.push("    )");
  const kdfb = icons.deviceLogos.fallback;
  lines.push("    /** The mark for a device client no logo matches: a generic display outline. */");
  lines.push(`    val FALLBACK: RegistryDeviceLogo = RegistryDeviceLogo(${kotlinStr(kdfb.id)}, ${kotlinStr(kdfb.name)}, emptyList(), ${kotlinStr(kdfb.path)})`);
  lines.push("    /** The first logo with a match term inside the device's client name, else [FALLBACK]. */");
  lines.push("    fun markFor(clientName: String?): RegistryDeviceLogo {");
  lines.push("        val name = clientName.orEmpty().lowercase()");
  lines.push("        return LOGOS.firstOrNull { logo -> logo.match.any { name.contains(it) } } ?: FALLBACK");
  lines.push("    }");
  lines.push("}");
  lines.push("");
  lines.push("/** One layer of a sign-in mark: SVG path data on a 24 by 24 grid; [argb] null means the text color (`ink`). */");
  lines.push("data class RegistrySignInMarkLayer(val path: String, val argb: Long?)");
  lines.push("");
  lines.push("/** A sign-in provider's own mark (`icons.json` `signInMarks`), drawn layer by layer. */");
  lines.push("data class RegistrySignInMark(val token: String, val name: String, val layers: List<RegistrySignInMarkLayer>)");
  lines.push("");
  lines.push("object RegistrySignInMarks {");
  lines.push("    val MARKS: Map<String, RegistrySignInMark> = mapOf(");
  for (const [token, mark] of Object.entries(icons.signInMarks.marks)) {
    const layers = mark.layers.map((l) => `RegistrySignInMarkLayer(${kotlinStr(l.path)}, ${l.fill === "ink" ? "null" : `0xFF${l.fill.slice(1)}L`})`).join(", ");
    lines.push(`        ${kotlinStr(token)} to RegistrySignInMark(${kotlinStr(token)}, ${kotlinStr(mark.name)}, listOf(${layers})),`);
  }
  lines.push("    )");
  lines.push("    /** The mark for an icon token such as `auth.google`, or null when it has none. */");
  lines.push("    fun markFor(token: String): RegistrySignInMark? = MARKS[token]");
  lines.push("}");
  lines.push("");
  emitIdObject("RegistryPlatformIds", caps.platforms);
  emitIdObject("RegistrySignInMethodIds", bundle.signIn.methods.map((m) => m.id));

  // Surface IDs (#283, ADR 0028). `RegistryCatalog.surface(id)` finds an
  // object by its `id` anywhere in surfaces.json, so a UI that names these
  // IDs must use the constants (a removed ID then fails to compile), and an
  // emitted ID must match exactly one object in the document.
  const { surfaces } = bundle;
  const surfaceIdGroups = {
    RegistryNoticeIds: surfaces.notices.items.map((n) => n.id),
    RegistryPromptIds: [...surfaces.prompts.items, ...surfaces.prompts.text].map((p) => p.id),
    RegistryPlacesScreenIds: ["labels", "emptyStates", "errors"]
      .flatMap((k) => (surfaces.prompts.placesScreen[k] ?? []).map((x) => x.id)),
    RegistryFirstRunStepIds: surfaces.firstRun.steps.map((s) => s.id),
    RegistryTaskAttributeIds: surfaces.taskAttributes.map((a) => a.id),
    RegistryTaskPageBlockIds: surfaces.taskPage.blocks.map((b) => b.id),
    // The task row parts (`taskRow`, ADR 0068): box marks, title-end glyphs, trailing items.
    RegistryTaskRowIds: [...(surfaces.taskRow?.box?.marks ?? []), ...(surfaces.taskRow?.titleEnd ?? []), ...(surfaces.taskRow?.trailing ?? [])]
      .map((part) => part.id),
    // Top-level surfaces looked up by id (taskRowMenu, taskSelection, ...).
    RegistrySurfaceIds: Object.values(surfaces)
      .filter((v) => v && typeof v === "object" && !Array.isArray(v) && typeof v.id === "string")
      .map((v) => v.id),
  };
  const idCounts = new Map();
  (function countIds(v) {
    if (Array.isArray(v)) return v.forEach(countIds);
    if (v && typeof v === "object") {
      if (typeof v.id === "string") idCounts.set(v.id, (idCounts.get(v.id) ?? 0) + 1);
      Object.values(v).forEach(countIds);
    }
  })(surfaces);
  for (const [objectName, ids] of Object.entries(surfaceIdGroups)) {
    for (const id of ids) {
      assert(idCounts.get(id) === 1, `surfaces.json: id "${id}" (${objectName}) must be unique in the document; RegistryCatalog.surface looks it up by id alone`);
    }
    emitIdObject(objectName, ids);
  }
  // Count phrase IDs (`prompts.countPhrases`): `countPhrase(id, …)` looks them
  // up in that list alone, so they need not be unique in the whole document.
  emitIdObject("RegistryCountPhraseIds", surfaces.prompts.countPhrases.map((p) => p.id));
  if (surfaces.taskDetail) {
    const detail = surfaces.taskDetail;
    assert(idCounts.get(detail.id) === 1, `surfaces.json: id "${detail.id}" must be unique in the document`);
    lines.push("/** Task detail surface (surfaces.json `taskDetail`): its ID and the keys of its field and control labels. */");
    lines.push("object RegistryTaskDetail {");
    lines.push(`    const val ID: String = ${kotlinStr(detail.id)}`);
    for (const [objectName, block] of [["Fields", detail.fields], ["Controls", detail.controls]]) {
      lines.push(`    object ${objectName} {`);
      for (const key of Object.keys(block ?? {})) {
        lines.push(`        const val ${kotlinConstName(key)}: String = ${kotlinStr(key)}`);
      }
      lines.push("    }");
    }
    lines.push("}");
    lines.push("");
  }

  lines.push("/** Capability status by canonical feature ID and platform. */");
  lines.push("object RegistryCapabilities {");
  lines.push("    val statusByFeatureAndPlatform: Map<String, Map<String, String>> = linkedMapOf(");
  for (const [featureId, capability] of Object.entries(caps.capabilities)) {
    lines.push(`        ${kotlinStr(featureId)} to linkedMapOf(`);
    for (const platform of caps.platforms) {
      lines.push(`            ${kotlinStr(platform)} to ${kotlinStr(capability[platform])},`);
    }
    lines.push("        ),");
  }
  lines.push("    )");
  lines.push("}");
  lines.push("");

  // The presentation registries are consumed at runtime by every client.
  // Keep their complete canonical JSON available to Kotlin as generated
  // resources too; Android must not grow hand-maintained copies of actions,
  // settings, surfaces, destinations, icons, tokens, or capability metadata.
  lines.push("/** Complete canonical registry documents for Kotlin/JVM clients. */");
  lines.push("object RegistryDocuments {");
  for (const [name, document] of Object.entries({
    entities: bundle.entities,
    rules: bundle.rules,
    icons: bundle.icons,
    tokens: bundle.tokens,
    capabilities: bundle.caps,
    settings: bundle.settings,
    destinations: bundle.dests,
    actions: bundle.actions,
    surfaces: bundle.surfaces,
    // The shape tour with its `sample` keys resolved from the cast (ADR 0087), so no client reads registry/cast.
    firstRunTour: bundle.firstRunTour,
    plans: bundle.plans,
    importSources: bundle.importSources,
    beta: bundle.beta,
    signIn: bundle.signIn,
    conformance: bundle.conformance,
    interop: bundle.interop,
    agentAccess: bundle.agentAccess,
    localizations: bundle.translations,
  })) {
    const value = JSON.stringify(document);
    // A JVM string constant cannot exceed the class-file UTF-8 limit. Split
    // into small pieces so future registry growth cannot make generation
    // silently produce an invalid class.
    const chunks = value.match(/[\s\S]{1,12000}/g) ?? [""];
    lines.push(`    val ${kotlinName(name)}Json: String = listOf(`);
    for (const chunk of chunks) lines.push(`        ${kotlinStr(chunk)},`);
    lines.push("    ).joinToString(\"\")");
  }
  lines.push("}");
  lines.push("");

  return lines.join("\n");
}
