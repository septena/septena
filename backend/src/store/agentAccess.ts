// What each connected agent may do (ADR 0096, docs/AGENT_PERMISSIONS_SPEC.md).
//
// Pure rules, no I/O: the task store calls them for every op of an agent push,
// and the connector calls them to scope reads. The primitives, the levels and
// the legacy set come from registry/agent-access.json; nothing here repeats
// them.

import { AGENT_ACCESS } from "../generated/registries.js";

export type AccessState = "allow" | "ask" | "off";
export type Primitive = (typeof AGENT_ACCESS.primitives)[number]["id"];
export type AccessStates = Record<Primitive, AccessState>;

/// One agent's access. `areas: null` = all lists; else area ids, where
/// `NO_AREA` stands for the Inbox and every task with no area.
export interface AgentAccess {
  states: AccessStates;
  areas: string[] | null;
}

export const PRIMITIVES: readonly Primitive[] = AGENT_ACCESS.primitives.map((p) => p.id);
export const NO_AREA = AGENT_ACCESS.lists.none.id;
export const CUSTOM_LEVEL = AGENT_ACCESS.custom.id;
export const LEVEL_IDS: readonly string[] = AGENT_ACCESS.levels.map((l) => l.id);
const STATES_OF = new Map<string, readonly string[]>(AGENT_ACCESS.primitives.map((p) => [p.id, p.states]));

const RANK: Record<AccessState, number> = { allow: 0, ask: 1, off: 2 };

/// The states of a level, or null for an unknown id.
export function levelStates(id: string): AccessStates | null {
  const level = AGENT_ACCESS.levels.find((l) => l.id === id);
  return level ? ({ ...level.states } as AccessStates) : null;
}

export const defaultAccess = (): AgentAccess => ({ states: levelStates(AGENT_ACCESS.defaultLevel)!, areas: null });
export const legacyAccess = (): AgentAccess => ({ states: { ...AGENT_ACCESS.legacy } as AccessStates, areas: null });

/// The level whose states equal `states`, else `custom`.
export function levelOf(states: AccessStates): string {
  for (const level of AGENT_ACCESS.levels) {
    if (PRIMITIVES.every((p) => (level.states as Record<string, string>)[p] === states[p])) return level.id;
  }
  return CUSTOM_LEVEL;
}

/// Reads a stored access. A primitive that is missing, or holds a state it
/// cannot take, reads as `off` (fail closed). A stored value that is not
/// JSON reads as all off.
export function parseAccess(raw: string | null | undefined): AgentAccess {
  let value: { states?: Record<string, unknown>; areas?: unknown } = {};
  try {
    value = raw ? JSON.parse(raw) : {};
  } catch {
    value = {};
  }
  return { states: cleanStates(value.states ?? {}), areas: cleanAreas(value.areas) };
}

export function cleanStates(input: Record<string, unknown>): AccessStates {
  const out = {} as AccessStates;
  for (const p of PRIMITIVES) {
    const s = input[p];
    out[p] = typeof s === "string" && STATES_OF.get(p)!.includes(s) ? (s as AccessState) : "off";
  }
  return out;
}

export function cleanAreas(input: unknown): string[] | null {
  if (!Array.isArray(input)) return null;
  return [...new Set(input.filter((a): a is string => typeof a === "string" && a.length > 0 && a.length <= 128))];
}

/// The worst state of the primitives an op needs.
export function stateFor(access: AgentAccess, needs: readonly Primitive[]): { state: AccessState; primitive: Primitive | null } {
  let worst: { state: AccessState; primitive: Primitive | null } = { state: "allow", primitive: null };
  for (const p of needs) {
    const s = access.states[p] ?? "off";
    if (RANK[s] > RANK[worst.state]) worst = { state: s, primitive: p };
  }
  return worst;
}

// ---- the map: op to primitive (spec §3) ----

const SCHEDULE_FIELDS = new Set([
  "today", "todaySetOn", "scheduled", "startTime", "durationMinutes", "timeZone", "deadline", "deferredDeadline",
  "waitingOn", "waitingSince", "fadedAt", "deferCount",
]);
const ORGANIZE_FIELDS = new Set(["area", "project", "heading", "position", "todayPosition"]);
/// Fields the store writes for bookkeeping, which need no primitive of their own.
const NEUTRAL_FIELDS = new Set(["touchedAt", "completedAt", "updatedAt"]);
const NOTE_FIELDS: Record<string, string> = { project: "notes", area: "context" };

export interface OpShape {
  op: "upsert" | "delete" | "appendTurn";
  entity?: string;
  id?: string;
  fields?: Record<string, unknown>;
}

/// The primitives one op needs. `isNew`: the row does not exist yet.
/// `ofNewTask`: the op hangs off a task this same push created. `kind`: the
/// task row's kind before the op (a heading is a task row of kind heading).
export function primitivesFor(op: OpShape, isNew: boolean, ofNewTask: boolean, kind: string | null = null): Primitive[] {
  if (op.op === "appendTurn") return ["comment"];
  const entity = op.entity ?? "";
  if (op.op === "delete") {
    if (entity === "task") return kind === "heading" ? ["structure", "delete"] : ["delete"];
    if (entity === "area" || entity === "project" || entity === "heading") return ["structure", "delete"];
    if (entity === "convo") return ["work"];
    return ofNewTask ? ["create"] : ["edit"];
  }
  const fields = op.fields ?? {};
  switch (entity) {
    case "task": {
      if (fields.kind === "heading" || kind === "heading") return ["structure"];
      if (isNew) return ["create"];
      const needs = new Set<Primitive>();
      for (const [name, value] of Object.entries(fields)) {
        if (NEUTRAL_FIELDS.has(name)) continue;
        if (name === "status") {
          needs.add(value === "cancelled" ? "cancel" : "complete");
        } else if (SCHEDULE_FIELDS.has(name) || name.startsWith("reminder") || name.startsWith("recurrence")) {
          needs.add("schedule");
        } else if (ORGANIZE_FIELDS.has(name)) {
          needs.add("organize");
        } else {
          needs.add("edit");
        }
      }
      return [...needs];
    }
    case "area":
    case "project": {
      const noteField = NOTE_FIELDS[entity];
      const names = Object.keys(fields).filter((n) => !NEUTRAL_FIELDS.has(n));
      if (!isNew && names.length > 0 && names.every((n) => n === noteField)) return ["comment"];
      return ["structure"];
    }
    case "heading":
      return ["structure"];
    case "checklistItem":
      if (ofNewTask) return ["create"];
      return "checked" in fields ? (Object.keys(fields).some((n) => n !== "checked" && !NEUTRAL_FIELDS.has(n)) ? ["complete", "edit"] : ["complete"]) : ["edit"];
    case "convo":
      return ["work"];
    case "taskRef":
    case "attachment":
      return ofNewTask ? ["create"] : ["edit"];
    case "tag":
      return ["edit"];
    case "setting":
      return op.id === "personalBrief" ? ["comment"] : ["__human__" as Primitive];
    default:
      // Settings, Do sessions and anything new: the person's alone unless
      // this map names it (ADR 0096 §4).
      return ["__human__" as Primitive];
  }
}

// ---- lists (spec §4) ----

/// True when a task, area or project with this area is in the agent's lists.
/// `area` is the effective area: the task's own, else its project's.
export function areaInScope(access: AgentAccess, area: string | null | undefined): boolean {
  if (access.areas === null) return true;
  return access.areas.includes(area ?? NO_AREA);
}

/// True when an agent event is visible to a connection whose list scope is
/// `areas` (`null` = all lists). Events without a task (`paused`, `unpaused`)
/// are never filtered. Otherwise `taskAreas` maps existing task ids to their
/// effective area (`null` = no area); a task absent from `taskAreas` is treated
/// as out of scope (fail closed). Shared by the MCP connector, SSE/WebSocket
/// wake stream, and outbound webhooks (spec §4, #1820).
export function agentEventVisible(
  event: { taskId: string | null },
  areas: readonly string[] | null,
  taskAreas: Readonly<Record<string, string | null>>,
): boolean {
  if (areas === null || event.taskId === null) return true;
  if (!Object.prototype.hasOwnProperty.call(taskAreas, event.taskId)) return false;
  return areas.includes(taskAreas[event.taskId] ?? NO_AREA);
}

/// Filters agent events to those visible under `areas` (`null` = all lists).
export function filterAgentEvents<T extends { taskId: string | null }>(
  events: readonly T[],
  areas: readonly string[] | null,
  taskAreas: Readonly<Record<string, string | null>>,
): T[] {
  if (areas === null) return [...events];
  return events.filter((ev) => agentEventVisible(ev, areas, taskAreas));
}
