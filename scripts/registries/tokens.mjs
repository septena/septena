import { assert } from "./lib/common.mjs";
import { avatarColorList } from "./task-surfaces.mjs";
import { L, swiftStr } from "./lib/swift.mjs";

export const LEAVE_MOTION_INT_KEYS = ["markInMs", "holdMs", "exitMs", "slideDistance", "deleteExitMs", "dissolveMs", "batchCap"];
/** Remote moments (`tokens.json` `motion.remoteMoment`, docs/HAPTICS_SPEC.md §3.1). */
export const REMOTE_MOMENT_INT_KEYS = ["dotPopMs", "handBackMs", "handBackDistance"];
export const REMOTE_MOMENT_FLOAT_KEYS = ["dotFromScale", "dotPeakScale"];
/** The once-a-day Today settle-in (`motion.todaySettleIn`, docs/TODAY_SETTLE_IN_SPEC.md). */
export const TODAY_SETTLE_IN_INT_KEYS = ["staggerMs", "durationMs", "maxRows", "riseDistance", "armMs"];

export function validateTokens(tokens, icons) {
  assert(tokens.version === 1, "tokens.json: version must be 1");
  assert(Array.isArray(tokens.accentPalette) && tokens.accentPalette.length >= 8, "tokens.json: accentPalette must have >= 8 hexes");
  for (const hex of tokens.accentPalette) {
    assert(/^#[0-9a-fA-F]{6}$/.test(hex), `tokens.json: invalid hex "${hex}"`);
  }
  if (tokens.fruitAccents !== undefined) {
    assert(Array.isArray(tokens.fruitAccents) && tokens.fruitAccents.length > 0, "tokens.json: fruitAccents must be non-empty array");
    for (const a of tokens.fruitAccents) {
      assert(typeof a.id === "string" && a.id.length > 0, "tokens.json: fruitAccent missing id");
      for (const h of [a.light, a.dark, a.checkLight, a.checkDark]) {
        assert(/^#[0-9a-fA-F]{6}$/.test(h), `tokens.json: fruitAccent ${a.id} invalid hex "${h}"`);
      }
    }
  }
  if (tokens.textures !== undefined) {
    assert(Array.isArray(tokens.textures) && tokens.textures.length > 0, "tokens.json: textures must be non-empty array");
    for (const t of tokens.textures) {
      assert(typeof t.id === "string" && t.id.length > 0, "tokens.json: texture missing id");
      assert(typeof t.name === "string" && t.name.length > 0, `tokens.json: texture ${t.id} missing name`);
    }
  }
  if (tokens.multicolorGlyphs !== undefined) {
    for (const [icon, role] of Object.entries(tokens.multicolorGlyphs.glyphs ?? {})) {
      assert(icons.icons?.[icon], `tokens.json: multicolorGlyphs icon "${icon}" is not in icons.json`);
      assert(/^#[0-9a-fA-F]{6}$/.test(tokens.colors?.[role] ?? ""), `tokens.json: multicolorGlyphs "${icon}" role "${role}" must name a hex in colors`);
    }
  }
  // Text tones (`ink`): one scale on every platform; Apple draws the named system label color.
  const INK_APPLE = { primary: "label", secondary: "secondaryLabel", tertiary: "tertiaryLabel" };
  for (const [tone, apple] of Object.entries(INK_APPLE)) {
    const t = tokens.ink?.[tone];
    assert(t && t.apple === apple, `tokens.json: ink.${tone}.apple must be "${apple}"`);
    for (const mode of ["light", "dark"]) assert(/^#[0-9A-F]{8}$/.test(t[mode] ?? ""), `tokens.json: ink.${tone}.${mode} must be #RRGGBBAA (uppercase)`);
  }
  assert(Object.keys(tokens.ink).filter((k) => k !== "description").length === 3, "tokens.json: ink has exactly primary, secondary and tertiary");
  // Surface tones (`surface`): one scale on every platform; Apple draws the named system color.
  const SURFACE_APPLE = { canvas: "systemGroupedBackground", paper: "secondarySystemGroupedBackground", raised: "secondarySystemBackground", line: "separator", control: "systemGray" };
  for (const [tone, apple] of Object.entries(SURFACE_APPLE)) {
    const t = tokens.surface?.[tone];
    assert(t && t.apple === apple, `tokens.json: surface.${tone}.apple must be "${apple}"`);
    for (const mode of ["light", "dark"]) assert(/^#[0-9A-F]{8}$/.test(t[mode] ?? ""), `tokens.json: surface.${tone}.${mode} must be #RRGGBBAA (uppercase)`);
  }
  assert(Object.keys(tokens.surface).filter((k) => k !== "description").length === Object.keys(SURFACE_APPLE).length, `tokens.json: surface has exactly ${Object.keys(SURFACE_APPLE).join(", ")}`);
  // Hover is a wash of the accent, weaker than every selection state, so a
  // hovered row never reads as a selected one (and never as the gray canvas).
  for (const mode of ["Light", "Dark"]) {
    const hover = tokens.selection?.[`pointerHoverAlpha${mode}`];
    const weakestSelection = tokens.selection?.[`unemphasizedAlpha${mode}`];
    assert(typeof hover === "number" && hover > 0 && hover < weakestSelection, `tokens.json: selection.pointerHoverAlpha${mode} must be a number in (0, unemphasizedAlpha${mode})`);
  }
  for (const mode of ["Light", "Dark"]) {
    const alpha = tokens.insertionMark?.[`alpha${mode}`];
    assert(typeof alpha === "number" && alpha > 0 && alpha <= 1, `tokens.json: insertionMark.alpha${mode} must be a number in (0, 1]`);
  }
  assert(Array.isArray(tokens.textScale?.steps) && tokens.textScale.steps.length === 5, "tokens.json: textScale must have 5 steps");
  const cm = tokens.motion?.completion;
  assert(cm && typeof cm === "object", "tokens.json: missing motion.completion");
  for (const k of ["settleDelayMs", "fadeOutMs", "checkPopMs", "pulseRingMs"]) {
    assert(Number.isInteger(cm[k]) && cm[k] > 0, `tokens.json: motion.completion.${k} must be a positive integer`);
  }
  for (const k of ["popFromScale", "popPeakScale", "markFromScale", "markPeakScale", "ringFromScale", "ringToScale", "ringOpacity"]) {
    assert(typeof cm[k] === "number" && cm[k] > 0, `tokens.json: motion.completion.${k} must be a positive number`);
  }
  assert(cm.ringOpacity <= 1, "tokens.json: motion.completion.ringOpacity must be at most 1");
  const cl = tokens.motion?.cleared;
  assert(cl && typeof cl === "object", "tokens.json: missing motion.cleared");
  for (const k of CLEARED_INT_KEYS) {
    assert(Number.isInteger(cl[k]) && cl[k] > 0, `tokens.json: motion.cleared.${k} must be a positive integer`);
  }
  for (const k of CLEARED_FLOAT_KEYS) {
    assert(typeof cl[k] === "number" && cl[k] > 0, `tokens.json: motion.cleared.${k} must be a positive number`);
  }
  assert(cl.coreOpacity <= 1, "tokens.json: motion.cleared.coreOpacity must be at most 1");
  assert(cl.minDistance < cl.maxDistance && cl.minSparkSize <= cl.maxSparkSize, "tokens.json: motion.cleared min values must not exceed max values");
  for (const k of ["proposalDash", "proposalGap"]) assert(typeof tokens.checkbox?.[k] === "number" && tokens.checkbox[k] > 0, `tokens.json: checkbox.${k} must be a positive number`);
  assert(Number.isInteger(tokens.checkbox.acceptCloseMs) && tokens.checkbox.acceptCloseMs > 0, "tokens.json: checkbox.acceptCloseMs must be a positive integer");
  for (const k of ["rowHeight", "touchTarget", "selectedHoldMs"]) assert(Number.isInteger(tokens.movePicker?.[k]) && tokens.movePicker[k] > 0, `tokens.json: movePicker.${k} must be a positive integer`);
  assert(Number.isInteger(tokens.movePicker.rowGap) && tokens.movePicker.rowGap >= 0, "tokens.json: movePicker.rowGap must be a non-negative integer");
  assert(tokens.movePicker.rowHeight <= tokens.movePicker.touchTarget, "tokens.json: movePicker.rowHeight must not exceed touchTarget");
  assert(Number.isInteger(tokens.reviewPreview?.maxHeight) && tokens.reviewPreview.maxHeight > 0, "tokens.json: reviewPreview.maxHeight must be a positive integer");
  const curve = tokens.checkbox.acceptCloseCurve;
  assert(Array.isArray(curve) && curve.length === 4 && curve.every((n) => typeof n === "number") && curve[0] >= 0 && curve[0] <= 1 && curve[2] >= 0 && curve[2] <= 1, "tokens.json: checkbox.acceptCloseCurve must be a cubic Bezier [x1, y1, x2, y2] with x1 and x2 in [0, 1]");
  assert(Number.isInteger(tokens.motion?.inboxZero?.holdMs) && tokens.motion.inboxZero.holdMs > 0, "tokens.json: motion.inboxZero.holdMs must be a positive integer");
  const lv = tokens.motion?.leave;
  assert(lv && typeof lv === "object", "tokens.json: missing motion.leave (docs/TASK_LEAVE_MOTION_SPEC.md)");
  for (const k of LEAVE_MOTION_INT_KEYS) {
    assert(Number.isInteger(lv[k]) && lv[k] > 0, `tokens.json: motion.leave.${k} must be a positive integer`);
  }
  assert(typeof lv.liftScale === "number" && lv.liftScale > 0 && lv.liftScale < 1, "tokens.json: motion.leave.liftScale must be a number in (0, 1)");
  assert(typeof lv.collapseOverlap === "number" && lv.collapseOverlap > 0 && lv.collapseOverlap <= 1, "tokens.json: motion.leave.collapseOverlap must be a number in (0, 1]");
  const rm = tokens.motion?.remoteMoment;
  assert(rm && typeof rm === "object", "tokens.json: missing motion.remoteMoment (docs/HAPTICS_SPEC.md §3.1)");
  for (const k of REMOTE_MOMENT_INT_KEYS) assert(Number.isInteger(rm[k]) && rm[k] > 0, `tokens.json: motion.remoteMoment.${k} must be a positive integer`);
  for (const k of REMOTE_MOMENT_FLOAT_KEYS) assert(typeof rm[k] === "number" && rm[k] > 0, `tokens.json: motion.remoteMoment.${k} must be a positive number`);
  assert(rm.dotFromScale < 1 && rm.dotPeakScale > 1, "tokens.json: motion.remoteMoment pops from below 1 through a peak above 1");
  const si = tokens.motion?.todaySettleIn;
  assert(si && typeof si === "object", "tokens.json: missing motion.todaySettleIn (docs/TODAY_SETTLE_IN_SPEC.md)");
  for (const k of TODAY_SETTLE_IN_INT_KEYS) {
    assert(Number.isInteger(si[k]) && si[k] > 0, `tokens.json: motion.todaySettleIn.${k} must be a positive integer`);
  }
  const sy = tokens.motion?.symbols;
  assert(sy && typeof sy === "object", "tokens.json: missing motion.symbols");
  assert(JSON.stringify(Object.keys(sy.kinds ?? {}).sort()) === JSON.stringify(Object.keys(SYMBOL_KINDS).sort()), `tokens.json: motion.symbols.kinds must be exactly ${Object.keys(SYMBOL_KINDS).join(", ")}`);
  for (const [kind, keys] of Object.entries(SYMBOL_KINDS)) {
    for (const k of keys) assert(typeof sy.kinds[kind][k] === "number" && sy.kinds[kind][k] > 0, `tokens.json: motion.symbols.kinds.${kind}.${k} must be a positive number`);
  }
  assert(Number.isInteger(sy.kinds.pop.durationMs) && Number.isInteger(sy.kinds.shake.durationMs) && Number.isInteger(sy.kinds.draw.durationMs) && Number.isInteger(sy.kinds.breathe.durationMs), "tokens.json: motion.symbols.kinds durationMs must be integers");
  assert(sy.kinds.breathe.minScale < 1 && sy.kinds.breathe.minOpacity < 1 && sy.kinds.draw.fromScale < 1, "tokens.json: motion.symbols breathe and draw minimums must be below 1");
  assert(JSON.stringify(Object.keys(sy.moments ?? {})) === JSON.stringify(SYMBOL_MOMENTS), `tokens.json: motion.symbols.moments must be exactly ${SYMBOL_MOMENTS.join(", ")} in that order`);
  for (const id of SYMBOL_MOMENTS) {
    const m = sy.moments[id];
    assert(SYMBOL_APPLE_EFFECTS.includes(m.apple), `tokens.json: motion.symbols.moments.${id}.apple must be one of ${SYMBOL_APPLE_EFFECTS.join(", ")}`);
    assert(typeof m.replace === "boolean", `tokens.json: motion.symbols.moments.${id}.replace must be a boolean`);
    assert(m.kind in SYMBOL_KINDS, `tokens.json: motion.symbols.moments.${id}.kind must be one of ${Object.keys(SYMBOL_KINDS).join(", ")}`);
    assert(SYMBOL_TRIGGERS.includes(m.trigger), `tokens.json: motion.symbols.moments.${id}.trigger must be one of ${SYMBOL_TRIGGERS.join(", ")}`);
  }
  const hp = tokens.haptics;
  assert(hp && typeof hp === "object", "tokens.json: missing haptics");
  for (const id of HAPTIC_EVENTS) {
    const e = hp.events?.[id];
    assert(e && typeof e.ios === "string" && typeof e.android === "string", `tokens.json: haptics.events.${id} needs ios and android`);
    assert(HAPTIC_MAC_FEELS.includes(e.mac), `tokens.json: haptics.events.${id}.mac must be one of ${HAPTIC_MAC_FEELS.join(", ")}`);
  }
  assert(Object.keys(hp.events).length === HAPTIC_EVENTS.length, `tokens.json: haptics.events must be exactly ${HAPTIC_EVENTS.join(", ")}`);
  for (const id of HAPTIC_PATTERNS) {
    const pt = hp.patterns?.[id];
    assert(pt && HAPTIC_EVENTS.includes(pt.fallback), `tokens.json: haptics.patterns.${id} needs a fallback event`);
    assert(Array.isArray(pt.beats) && pt.beats.length > 0, `tokens.json: haptics.patterns.${id} needs beats`);
    for (const b of pt.beats) {
      assert(b.kind === "transient" || b.kind === "continuous", `tokens.json: haptics.patterns.${id} beat kind`);
      assert(Number.isInteger(b.atMs) && b.atMs >= 0, `tokens.json: haptics.patterns.${id} beat atMs`);
      assert(b.kind === "transient" || (Number.isInteger(b.durationMs) && b.durationMs > 0), `tokens.json: haptics.patterns.${id} continuous beat needs durationMs`);
      for (const k of ["intensity", "sharpness"]) assert(typeof b[k] === "number" && b[k] >= 0 && b[k] <= 1, `tokens.json: haptics.patterns.${id} beat ${k} must be in [0, 1]`);
    }
  }
  assert(Object.keys(hp.patterns).length === HAPTIC_PATTERNS.length, `tokens.json: haptics.patterns must be exactly ${HAPTIC_PATTERNS.join(", ")}`);
}


export const HAPTIC_EVENTS = ["press", "selection", "commit", "threshold", "success", "warning"];
/** The trackpad feels (`haptics.events.*.mac`): NSHapticFeedbackManager.FeedbackPattern cases, or none. */
export const HAPTIC_MAC_FEELS = ["none", "generic", "alignment", "levelChange"];
/** The day-cleared burst (`tokens.json` `motion.cleared`). */
export const CLEARED_INT_KEYS = ["minDoneToday", "sparkCount", "travelMs", "corePopMs", "minDistance", "maxDistance", "gravity", "minSparkSize", "maxSparkSize", "spinDegrees", "coreDiameter"];
export const CLEARED_FLOAT_KEYS = ["corePeakScale", "coreOpacity"];

export const HAPTIC_PATTERNS = ["taskDone", "taskDoneToday", "dayCleared", "inboxCleared", "proposalArrived", "ghostCheck", "agentReplied", "handedBack"];
/** Symbol motion (`tokens.json` `motion.symbols`): the moments, their SF Symbol effects and the equivalents elsewhere. */
export const SYMBOL_MOMENTS = ["star", "todayMark", "listSelect", "reminderSet", "magicPlus", "syncActive", "emptyState"];
export const SYMBOL_APPLE_EFFECTS = ["bounce", "wiggle", "breathe", "drawOn"];
export const SYMBOL_KINDS = { pop: ["durationMs", "peakScale"], shake: ["durationMs", "degrees"], draw: ["durationMs", "fromScale"], breathe: ["durationMs", "minScale", "minOpacity"] };
export const SYMBOL_TRIGGERS = ["change", "appear", "active"];


export function swiftTokens(lines, bundle, ctx) {
  const { tokens } = bundle;
  // 4. Design Tokens
  lines.push("/// Exotic-fruit app accent descriptor (`registry/tokens.json`, ADR 0019).");
  lines.push("struct RegistryFruitAccent: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  let name: String");
  lines.push("  let origin: String");
  lines.push("  let lightHex: String");
  lines.push("  let darkHex: String");
  lines.push("  let checkLightHex: String");
  lines.push("  let checkDarkHex: String");
  lines.push("  let multicolor: Bool");
  lines.push("}");
  lines.push("");
  lines.push("/// One avatar fill: a single-color fruit accent (`registry/tokens.json` `avatarColors`, #857).");
  lines.push("struct RegistryAvatarColor: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  let name: String");
  lines.push("  let lightHex: String");
  lines.push("  let darkHex: String");
  lines.push("  /// Ink for initials on the fill.");
  lines.push("  let inkLightHex: String");
  lines.push("  let inkDarkHex: String");
  lines.push("}");
  lines.push("");
  lines.push("/// One haptic beat (`registry/tokens.json` `haptics.patterns`). A continuous beat lasts durationMs.");
  lines.push("struct RegistryHapticBeat: Sendable, Hashable {");
  lines.push("  let continuous: Bool");
  lines.push("  let atMs: Int");
  lines.push("  let durationMs: Int");
  lines.push("  let intensity: Float");
  lines.push("  let sharpness: Float");
  lines.push("}");
  lines.push("");
  lines.push("/// A composed haptic and the vocabulary event (`haptics.events`) a device without composed haptics plays.");
  lines.push("struct RegistryHapticPattern: Sendable, Hashable {");
  lines.push("  let beats: [RegistryHapticBeat]");
  lines.push("  let fallback: String");
  lines.push("}");
  lines.push("");
  lines.push("/// One symbol-motion moment (`registry/tokens.json` `motion.symbols`): the SF Symbol effect, whether a symbol change uses the replace transition, the equivalent kind other shells play, and when it plays.");
  lines.push("struct RegistrySymbolMoment: Sendable, Hashable {");
  lines.push("  let id: String");
  lines.push("  let apple: String");
  lines.push("  let replace: Bool");
  lines.push("  let kind: String");
  lines.push("  let trigger: String");
  lines.push("}");
  lines.push("");
  lines.push("/// Procedural header-wash texture descriptor (`registry/tokens.json`, ADR 0019).");
  lines.push("struct RegistryTextureOption: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  let name: String");
  lines.push("  let tag: String");
  lines.push("}");
  lines.push("");
  lines.push("/// Shared numeric and palette design tokens (`registry/tokens.json`).");
  lines.push("enum RegistryTokens {");
  lines.push("  enum Selection {");
  lines.push(`    static let emphasizedAlphaLight: Double = ${tokens.selection.emphasizedAlphaLight}`);
  lines.push(`    static let emphasizedAlphaDark: Double = ${tokens.selection.emphasizedAlphaDark}`);
  lines.push(`    static let unemphasizedAlphaLight: Double = ${tokens.selection.unemphasizedAlphaLight}`);
  lines.push(`    static let unemphasizedAlphaDark: Double = ${tokens.selection.unemphasizedAlphaDark}`);
  lines.push(`    static let chipSelectedFillOpacity: Double = ${tokens.selection.chipSelectedFillOpacity}`);
  lines.push(`    static let pointerHoverAlphaLight: Double = ${tokens.selection.pointerHoverAlphaLight}`);
  lines.push(`    static let pointerHoverAlphaDark: Double = ${tokens.selection.pointerHoverAlphaDark}`);
  lines.push("  }");
  lines.push("  /// The insertion mark's opacity over the Magic Plus color (`tokens.json` `insertionMark`).");
  lines.push("  enum InsertionMark {");
  lines.push(`    static let alphaLight: Double = ${tokens.insertionMark.alphaLight}`);
  lines.push(`    static let alphaDark: Double = ${tokens.insertionMark.alphaDark}`);
  lines.push("  }");
  lines.push("  /// The dashed outline of a proposal box (`tokens.json` `checkbox`).");
  lines.push("  enum Checkbox {");
  lines.push(`    static let proposalDash: Double = ${tokens.checkbox.proposalDash}`);
  lines.push(`    static let proposalGap: Double = ${tokens.checkbox.proposalGap}`);
  lines.push("    /// The accept motion: the dashes close into a solid line over this many ms.");
  lines.push(`    static let acceptCloseMs: Int = ${tokens.checkbox.acceptCloseMs}`);
  lines.push("    /// The accept motion's cubic Bezier: x1, y1, x2, y2.");
  lines.push(`    static let acceptCloseCurve: [Double] = [${tokens.checkbox.acceptCloseCurve.map(Number).join(", ")}]`);
  lines.push("  }");
  lines.push("  /// The Move picker's rows (`tokens.json` `movePicker`, #1665): points, ms.");
  lines.push("  enum MovePicker {");
  for (const k of ["rowHeight", "touchTarget", "rowGap"]) lines.push(`    static let ${k}: Double = ${tokens.movePicker[k]}`);
  lines.push(`    static let selectedHoldMs: Int = ${tokens.movePicker.selectedHoldMs}`);
  lines.push("  }");
  lines.push("  /// The attached image preview above Accept in Review and on the task page (`tokens.json` `reviewPreview`, #1915).");
  lines.push("  enum ReviewPreview {");
  lines.push(`    static let maxHeight: Double = ${tokens.reviewPreview.maxHeight}`);
  lines.push("  }");
  lines.push("  enum Radii {");
  lines.push(`    static let card: Double = ${tokens.radii.card}`);
  lines.push(`    static let small: Double = ${tokens.radii.small}`);
  lines.push(`    static let transientSurface: Double = ${tokens.radii.transientSurface}`);
  lines.push("  }");
  lines.push("  enum Spacing {");
  lines.push(`    static let xs: Double = ${tokens.spacing.xs}`);
  lines.push(`    static let sm: Double = ${tokens.spacing.sm}`);
  lines.push(`    static let md: Double = ${tokens.spacing.md}`);
  lines.push(`    static let lg: Double = ${tokens.spacing.lg}`);
  lines.push(`    static let pageGutter: Double = ${tokens.spacing.pageGutter}`);
  lines.push(`    static let pageTop: Double = ${tokens.spacing.pageTop}`);
  lines.push("  }");
  lines.push("  enum DesktopColumn {");
  lines.push(`    static let marginFraction: Double = ${tokens.desktopColumn.marginFraction}`);
  lines.push(`    static let minInset: Double = ${tokens.desktopColumn.minInset}`);
  lines.push(`    static let maxInset: Double = ${tokens.desktopColumn.maxInset}`);
  lines.push(`    static let verticalInset: Double = ${tokens.desktopColumn.verticalInset}`);
  lines.push(`    static let titleBarGap: Double = ${tokens.desktopColumn.titleBarGap}`);
  lines.push("  }");
  lines.push("  enum CompletionMotion {");
  lines.push(`    static let settleDelayMs: Int = ${tokens.motion.completion.settleDelayMs}`);
  lines.push(`    static let fadeOutMs: Int = ${tokens.motion.completion.fadeOutMs}`);
  lines.push(`    static let checkPopMs: Int = ${tokens.motion.completion.checkPopMs}`);
  lines.push(`    static let pulseRingMs: Int = ${tokens.motion.completion.pulseRingMs}`);
  for (const k of ["popFromScale", "popPeakScale", "markFromScale", "markPeakScale", "ringFromScale", "ringToScale", "ringOpacity"]) {
    lines.push(`    static let ${k}: Double = ${Number(tokens.motion.completion[k])}`);
  }
  lines.push("  }");
  lines.push("  /// The day-cleared burst (`motion.cleared`): sparks and a core ring from one point. Plays only when at least `minDoneToday` tasks are done today.");
  lines.push("  enum ClearedMotion {");
  for (const k of CLEARED_INT_KEYS) {
    lines.push(`    static let ${k}: Int = ${tokens.motion.cleared[k]}`);
  }
  for (const k of CLEARED_FLOAT_KEYS) {
    lines.push(`    static let ${k}: Double = ${Number(tokens.motion.cleared[k])}`);
  }
  lines.push("  }");
  lines.push("  /// The Inbox zero header motion (`motion.inboxZero`, docs/INBOX_ZERO_MOTION_SPEC.md).");
  lines.push("  enum InboxZeroMotion {");
  lines.push(`    static let holdMs: Int = ${tokens.motion.inboxZero.holdMs}`);
  lines.push("  }");
  lines.push("  /// Task leave motion (`motion.leave`, docs/TASK_LEAVE_MOTION_SPEC.md).");
  lines.push("  enum LeaveMotion {");
  for (const k of LEAVE_MOTION_INT_KEYS) {
    lines.push(`    static let ${k}: Int = ${tokens.motion.leave[k]}`);
  }
  lines.push(`    static let liftScale: Double = ${Number(tokens.motion.leave.liftScale)}`);
  lines.push("    /// The share of the exit that plays on the row before the list collapses its slot.");
  lines.push(`    static let collapseOverlap: Double = ${Number(tokens.motion.leave.collapseOverlap)}`);
  lines.push("  }");
  lines.push("  /// Remote moments (`motion.remoteMoment`, docs/HAPTICS_SPEC.md §3.1): the corner dot pop of an agent reply and the hand-back slide into Review.");
  lines.push("  enum RemoteMomentMotion {");
  for (const k of REMOTE_MOMENT_INT_KEYS) lines.push(`    static let ${k}: Int = ${tokens.motion.remoteMoment[k]}`);
  for (const k of REMOTE_MOMENT_FLOAT_KEYS) lines.push(`    static let ${k}: Double = ${Number(tokens.motion.remoteMoment[k])}`);
  lines.push("  }");
  lines.push("  /// The once-a-day Today settle-in (`motion.todaySettleIn`, docs/TODAY_SETTLE_IN_SPEC.md).");
  lines.push("  enum TodaySettleInMotion {");
  for (const k of TODAY_SETTLE_IN_INT_KEYS) {
    lines.push(`    static let ${k}: Int = ${tokens.motion.todaySettleIn[k]}`);
  }
  lines.push("  }");
  lines.push("  /// Symbol motion (`motion.symbols`, docs/DesignSpec.md section 9): one effect per meaning.");
  lines.push("  enum SymbolMotion {");
  for (const id of SYMBOL_MOMENTS) {
    const m = tokens.motion.symbols.moments[id];
    lines.push(`    static let ${id} = RegistrySymbolMoment(id: ${swiftStr(id)}, apple: ${swiftStr(m.apple)}, replace: ${m.replace}, kind: ${swiftStr(m.kind)}, trigger: ${swiftStr(m.trigger)})`);
  }
  lines.push("  }");
  lines.push("  /// The trackpad feel of each haptic verb (`haptics.events.*.mac`, docs/HAPTICS_SPEC.md §4): a trackpad feedback pattern name, or \"none\". Played by KitHaptics.");
  lines.push("  enum MacHapticFeels {");
  for (const id of HAPTIC_EVENTS) lines.push(`    static let ${id} = ${swiftStr(tokens.haptics.events[id].mac)}`);
  lines.push("  }");
  lines.push("  /// The composed completion haptics (`haptics.patterns`, docs/HAPTICS_SPEC.md).");
  lines.push("  enum HapticPatterns {");
  for (const id of HAPTIC_PATTERNS) {
    const pt = tokens.haptics.patterns[id];
    lines.push(`    static let ${id} = RegistryHapticPattern(beats: [`);
    for (const b of pt.beats) {
      lines.push(`      RegistryHapticBeat(continuous: ${b.kind === "continuous"}, atMs: ${b.atMs}, durationMs: ${b.durationMs ?? 0}, intensity: ${b.intensity}, sharpness: ${b.sharpness}),`);
    }
    lines.push(`    ], fallback: ${swiftStr(pt.fallback)})`);
  }
  lines.push("  }");
  lines.push(`  static let accentPalette: [String] = [${tokens.accentPalette.map(swiftStr).join(", ")}]`);
  lines.push("  static let avatarColors: [RegistryAvatarColor] = [");
  for (const c of avatarColorList(tokens)) {
    lines.push(`    RegistryAvatarColor(id: ${swiftStr(c.id)}, name: ${L(c.name, c, "name")}, lightHex: ${swiftStr(c.light)}, darkHex: ${swiftStr(c.dark)}, inkLightHex: ${swiftStr(c.inkLight)}, inkDarkHex: ${swiftStr(c.inkDark)}),`);
  }
  lines.push("  ]");
  lines.push(`  /// The fill of an account that never picked one, and of a member without an avatar.`);
  lines.push(`  static let avatarDefaultColorId = ${swiftStr(tokens.avatarColors.default)}`);
  lines.push("  /// Tag colors stored before the fruit palette, read as the nearest fruit (`tokens.json` `tagColors.legacy`).");
  lines.push(`  static let tagColorLegacy: [String: String] = [${Object.entries(tokens.tagColors.legacy).map(([k, v]) => `${swiftStr(k)}: ${swiftStr(v)}`).join(", ")}]`);
  lines.push("  static let fruitAccents: [RegistryFruitAccent] = [");
  for (const a of tokens.fruitAccents ?? []) {
    lines.push(`    RegistryFruitAccent(id: ${swiftStr(a.id)}, name: ${L(a.name, a, "name")}, origin: ${swiftStr(a.origin)}, lightHex: ${swiftStr(a.light)}, darkHex: ${swiftStr(a.dark)}, checkLightHex: ${swiftStr(a.checkLight)}, checkDarkHex: ${swiftStr(a.checkDark)}, multicolor: ${Boolean(a.multicolor)}),`);
  }
  lines.push("  ]");
  lines.push("  /// Icon id → hex for icons that keep their semantic color under the");
  lines.push("  /// multicolor fruit (`multicolorGlyphs`); other fruits tint them with the accent.");
  lines.push(`  static let multicolorGlyphHex: [String: String] = [${Object.entries(tokens.multicolorGlyphs?.glyphs ?? {}).map(([icon, role]) => `${swiftStr(icon)}: ${swiftStr(tokens.colors[role])}`).join(", ") || ":"}]`);
  lines.push("  static let textures: [RegistryTextureOption] = [");
  for (const t of tokens.textures ?? []) {
    lines.push(`    RegistryTextureOption(id: ${swiftStr(t.id)}, name: ${L(t.name, t, "name")}, tag: ${L(t.tag, t, "tag")}),`);
  }
  lines.push("  ]");
  lines.push("  static let textScaleFactors: [Int: Double] = [");
  for (const s of tokens.textScale.steps) {
    lines.push(`    ${s.step}: ${s.factor},`);
  }
  lines.push("  ]");
  lines.push("}");
  lines.push("");
}
