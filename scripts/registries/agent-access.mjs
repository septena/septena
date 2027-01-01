import { assert } from "./lib/common.mjs";
import { swiftTemplate } from "./l10n.mjs";
import { BY_KEY, L, swiftStr } from "./lib/swift.mjs";

const NO_DASH = /[–—]/;

/// registry/agent-access.json (ADR 0096): the primitives, their states and
/// the levels. Every level and `legacy` names a state for every primitive,
/// and only a state the primitive can take.
export function validateAgentAccess(file) {
  assert(file.version === 1, "agent-access.json: version must be 1");
  const stateIds = file.states.map((s) => s.id);
  assert(JSON.stringify(stateIds) === JSON.stringify(["allow", "ask", "off"]), "agent-access.json: states must be allow, ask, off");
  const prims = new Map();
  for (const p of file.primitives) {
    assert(/^[a-z]+$/.test(p.id) && !prims.has(p.id), `agent-access.json: bad or duplicate primitive "${p.id}"`);
    assert(p.states.length >= 2 && p.states.every((s) => stateIds.includes(s)) && p.states.includes("allow") && p.states.includes("off"),
      `agent-access.json: primitive ${p.id} needs allow and off, and known states only`);
    for (const f of ["title", "detail"]) assert(typeof p[f] === "string" && p[f] && !NO_DASH.test(p[f]), `agent-access.json: primitive ${p.id} needs a ${f} with no em or en dash`);
    prims.set(p.id, p);
  }
  const checkSet = (name, states) => {
    assert(states && typeof states === "object", `agent-access.json: ${name} needs states`);
    assert(Object.keys(states).length === prims.size, `agent-access.json: ${name} must name every primitive`);
    for (const [id, state] of Object.entries(states)) {
      const p = prims.get(id);
      assert(p, `agent-access.json: ${name} names unknown primitive "${id}"`);
      assert(p.states.includes(state), `agent-access.json: ${name} gives ${id} the state "${state}", which it cannot take`);
    }
  };
  const levels = new Set();
  for (const lv of file.levels) {
    assert(/^[a-z]+$/.test(lv.id) && !levels.has(lv.id) && lv.id !== file.custom.id, `agent-access.json: bad or duplicate level "${lv.id}"`);
    levels.add(lv.id);
    for (const f of ["title", "detail"]) assert(typeof lv[f] === "string" && lv[f] && !NO_DASH.test(lv[f]), `agent-access.json: level ${lv.id} needs a ${f} with no em or en dash`);
    checkSet(`level ${lv.id}`, lv.states);
  }
  assert(levels.has(file.defaultLevel), `agent-access.json: defaultLevel "${file.defaultLevel}" is not a level`);
  checkSet("legacy", file.legacy);
  assert(file.lists?.none?.id === "none", "agent-access.json: lists.none.id must be none");
  for (const k of HELD_STATES) {
    assert(typeof file.activity?.[k] === "string" && file.activity[k] && !NO_DASH.test(file.activity[k]), `agent-access.json: activity.${k} needs text with no em or en dash`);
  }
  // A held change is a question turn (ADR 0071), so its copy keeps the
  // turn limits: a header of at most 12 characters, a question that ends
  // with "?", and two distinct option labels. Only the backend reads it.
  const pd = file.pending;
  assert(pd && typeof pd === "object", "agent-access.json: pending is required");
  for (const k of ["header", "question", "apply", "applyDetail", "dismiss", "dismissDetail"]) {
    assert(typeof pd[k] === "string" && pd[k] && !NO_DASH.test(pd[k]), `agent-access.json: pending.${k} needs text with no em or en dash`);
  }
  assert(pd.header.length <= 12, "agent-access.json: pending.header is at most 12 characters");
  assert(pd.question.includes("{agent}") && pd.question.trim().endsWith("?"), "agent-access.json: pending.question names {agent} and ends with ?");
  assert(pd.apply.toLowerCase() !== pd.dismiss.toLowerCase(), "agent-access.json: pending.apply and pending.dismiss must differ");
  assert(pd.fields && Object.values(pd.fields).every((v) => typeof v === "string" && v), "agent-access.json: pending.fields maps field names to labels");
  // The level offer (ADR 0098): the backend reads the bar, the apps the copy.
  const offer = file.offer;
  assert(offer && typeof offer === "object", "agent-access.json: offer is required");
  for (const k of ["upDays", "upChanges", "downDays", "downUndos", "quietDays"]) {
    assert(Number.isInteger(offer.bar?.[k]) && offer.bar[k] > 0, `agent-access.json: offer.bar.${k} must be a positive integer`);
  }
  for (const [k, names] of Object.entries(OFFER_COPY)) {
    assert(typeof offer[k] === "string" && offer[k] && !NO_DASH.test(offer[k]), `agent-access.json: offer.${k} needs text with no em or en dash`);
    for (const n of names) assert(offer[k].includes(`{${n}}`), `agent-access.json: offer.${k} must name {${n}}`);
  }
  // Pause one agent (#1916).
  const pause = file.pause;
  assert(pause && typeof pause === "object", "agent-access.json: pause is required");
  for (const k of PAUSE_COPY) {
    assert(typeof pause[k] === "string" && pause[k] && !NO_DASH.test(pause[k]), `agent-access.json: pause.${k} needs text with no em or en dash`);
  }
  // Agent run log (#1914).
  const runs = file.runs;
  assert(runs && typeof runs === "object", "agent-access.json: runs is required");
  for (const k of RUNS_COPY) {
    assert(typeof runs[k] === "string" && runs[k] && !NO_DASH.test(runs[k]), `agent-access.json: runs.${k} needs text with no em or en dash`);
  }
  assert(runs.states && typeof runs.states === "object", "agent-access.json: runs.states is required");
  for (const k of RUN_STATES) {
    assert(typeof runs.states[k] === "string" && runs.states[k] && !NO_DASH.test(runs.states[k]), `agent-access.json: runs.states.${k} needs text with no em or en dash`);
  }
  assert(runs.reasons && typeof runs.reasons === "object", "agent-access.json: runs.reasons is required");
  for (const [k, names] of Object.entries(RUN_REASONS)) {
    assert(typeof runs.reasons[k] === "string" && runs.reasons[k] && !NO_DASH.test(runs.reasons[k]), `agent-access.json: runs.reasons.${k} needs text with no em or en dash`);
    for (const n of names) assert(runs.reasons[k].includes(`{${n}}`), `agent-access.json: runs.reasons.${k} must name {${n}}`);
  }
}

/// The offer's strings, each with the placeholders it must name.
const OFFER_COPY = {
  title: [], detail: [], up: ["agent", "count", "days"], down: ["agent", "count", "days"],
  upNext: ["level", "detail"], downNext: ["level", "detail"], now: ["level"], allow: [], dismiss: [], ended: [],
};

/// The words for pausing one agent (#1916).
const PAUSE_COPY = ["pause", "resume", "paused", "detail", "allPaused"];

/// The words for agent runs and failed starts (#1914).
const RUNS_COPY = ["title", "tryAgain", "retrying", "paused", "stopped"];
const RUN_STATES = ["starting", "started", "finished", "failed"];
const RUN_REASONS = {
  webhook_failed: [],
  webhook_failed_status: ["status"],
  webhook_disabled: [],
  claim_timeout: [],
};

/// The Activity words for a held change's state (#1817).
const HELD_STATES = ["waiting", "applied", "dismissed", "expired"];

/// The Swift section: `RegistryAgentAccess`.
export function swiftAgentAccess(lines, bundle) {
  const a = bundle.agentAccess;
  const dict = (states) => `[${Object.entries(states).map(([k, v]) => `${swiftStr(k)}: ${swiftStr(v)}`).join(", ")}]`;
  lines.push("// MARK: - Agent access (registry/agent-access.json, ADR 0096)");
  lines.push("");
  lines.push("/// One kind of change an agent may make (`registry/agent-access.json` `primitives`).");
  lines.push("struct RegistryAgentPrimitive: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  let title: String");
  lines.push("  let detail: String");
  lines.push("  /// The states this primitive can take: `allow`, `ask`, `off`.");
  lines.push("  let states: [String]");
  lines.push("}");
  lines.push("");
  lines.push("/// A named set of states (`levels`).");
  lines.push("struct RegistryAgentLevel: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  let title: String");
  lines.push("  let detail: String");
  lines.push("  let states: [String: String]");
  lines.push("}");
  lines.push("");
  lines.push("/// What each connected agent may do. The backend enforces it; the apps render it.");
  lines.push("enum RegistryAgentAccess {");
  lines.push("  static var stateTitles: [String: String] {");
  lines.push(`    [${a.states.map((s) => `${swiftStr(s.id)}: ${L(s.title, s, "title")}`).join(", ")}]`);
  lines.push("  }");
  lines.push("  static var primitives: [RegistryAgentPrimitive] {");
  lines.push("    [");
  for (const p of a.primitives) {
    lines.push(`      RegistryAgentPrimitive(id: ${swiftStr(p.id)}, title: ${L(p.title, p, "title")}, detail: ${L(p.detail, p, "detail")}, states: [${p.states.map(swiftStr).join(", ")}]),`);
  }
  lines.push("    ]");
  lines.push("  }");
  lines.push("  static var levels: [RegistryAgentLevel] {");
  lines.push("    [");
  for (const lv of a.levels) {
    lines.push(`      RegistryAgentLevel(id: ${swiftStr(lv.id)}, title: ${L(lv.title, lv, "title")}, detail: ${L(lv.detail, lv, "detail")}, states: ${dict(lv.states)}),`);
  }
  lines.push("    ]");
  lines.push("  }");
  lines.push(`  static let defaultLevel: String = ${swiftStr(a.defaultLevel)}`);
  lines.push(`  static let customID: String = ${swiftStr(a.custom.id)}`);
  lines.push(`  static var customTitle: String { ${L(a.custom.title, a.custom, "title")} }`);
  lines.push(`  static var customDetail: String { ${L(a.custom.detail, a.custom, "detail")} }`);
  lines.push(`  static let noAreaID: String = ${swiftStr(a.lists.none.id)}`);
  lines.push("  enum Lists {");
  lines.push(`    static var title: String { ${L(a.lists.title, a.lists, "title")} }`);
  lines.push(`    static var all: String { ${L(a.lists.all, a.lists, "all")} }`);
  lines.push(`    static var chosen: String { ${L(a.lists.chosen, a.lists, "chosen")} }`);
  lines.push(`    static var noArea: String { ${L(a.lists.none.title, a.lists.none, "title")} }`);
  lines.push(`    static var detail: String { ${L(a.lists.detail, a.lists, "detail")} }`);
  lines.push("  }");
  lines.push("  enum Activity {");
  lines.push(`    static var title: String { ${L(a.activity.title, a.activity, "title")} }`);
  lines.push(`    static var empty: String { ${L(a.activity.empty, a.activity, "empty")} }`);
  lines.push(`    static var refused: String { ${L(a.activity.refused, a.activity, "refused")} }`);
  lines.push(`    static var detail: String { ${L(a.activity.detail, a.activity, "detail")} }`);
  lines.push(`    static var undo: String { ${L(a.activity.undo, a.activity, "undo")} }`);
  lines.push(`    static var undone: String { ${L(a.activity.undone, a.activity, "undone")} }`);
  lines.push(`    static var changed: String { ${L(a.activity.changed, a.activity, "changed")} }`);
  for (const k of HELD_STATES) lines.push(`    static var ${k}: String { ${L(a.activity[k], a.activity, k)} }`);
  lines.push("  }");
  lines.push("  /// The level offer in Review (ADR 0098).");
  lines.push("  enum Offer {");
  for (const [k, names] of Object.entries(OFFER_COPY)) {
    if (names.length) {
      const { params, body } = swiftTemplate(BY_KEY, a.offer[k]);
      lines.push(`    static func ${k}(${params}) -> String { ${body} }`);
    } else {
      lines.push(`    static var ${k}: String { ${L(a.offer[k], a.offer, k)} }`);
    }
  }
  lines.push("  }");
  lines.push("  /// Pause one agent (#1916).");
  lines.push("  enum Pause {");
  for (const k of PAUSE_COPY) {
    lines.push(`    static var ${k}: String { ${L(a.pause[k], a.pause, k)} }`);
  }
  lines.push("  }");
  lines.push("  /// Agent run log and failed starts (#1914).");
  lines.push("  enum Runs {");
  for (const k of RUNS_COPY) {
    lines.push(`    static var ${k}: String { ${L(a.runs[k], a.runs, k)} }`);
  }
  lines.push("    static var stateTitles: [String: String] {");
  lines.push(`      [${RUN_STATES.map((s) => `${swiftStr(s)}: ${L(a.runs.states[s], a.runs.states, s)}`).join(", ")}]`);
  lines.push("    }");
  lines.push(`    static var webhookFailed: String { ${L(a.runs.reasons.webhook_failed, a.runs.reasons, "webhook_failed")} }`);
  {
    const { params, body } = swiftTemplate(BY_KEY, a.runs.reasons.webhook_failed_status);
    lines.push(`    static func webhookFailedStatus(${params}) -> String { ${body} }`);
  }
  lines.push(`    static var webhookDisabled: String { ${L(a.runs.reasons.webhook_disabled, a.runs.reasons, "webhook_disabled")} }`);
  lines.push(`    static var claimTimeout: String { ${L(a.runs.reasons.claim_timeout, a.runs.reasons, "claim_timeout")} }`);
  lines.push("  }");
  lines.push(`  static var accessTitle: String { ${L(a.accessTitle, a, "accessTitle")} }`);
  lines.push(`  static var accessFooter: String { ${L(a.accessFooter, a, "accessFooter")} }`);
  lines.push("  /// The level whose states equal `states`, else `customID`.");
  lines.push("  static func level(of states: [String: String]) -> String {");
  lines.push("    levels.first { $0.states == states }?.id ?? customID");
  lines.push("  }");
  lines.push("}");
  lines.push("");
}
