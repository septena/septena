import type { Env } from "../env.js";
import {
  decide,
  historyEdgeUpsell,
  memoryCutoff,
  memoryEdge,
  planCheckFailed,
  planFor,
  upsellLine,
  type PlanState,
} from "./entitlement.js";

// The memory window for agent reads (ADR 0075). Every read an agent makes
// (MCP and /v1) passes the items it would return through `remember`, which
// keeps what the plan remembers and counts what it hides. Nothing is deleted:
// an upgrade moves the edge back and the items show again.
//
// Log-only mode (ENTITLEMENT_ENFORCE != "true") hides nothing. It logs
// `entitlement_would_block` once per read that would hide something.

export interface Memory {
  /// The plan, or null when the plan check failed (reads fail open).
  state: PlanState | null;
  /// Items older than this are hidden. null: nothing is hidden.
  cutoff: string | null;
  /// Where the window would be in enforce mode, for the log-only check.
  edge: string | null;
}

/// The window for one read. Never throws: a failed plan check reads with no
/// window, so a store hiccup never hides a person's tasks from their agent.
export async function memoryFor(env: Env, userId: string, surface: string): Promise<Memory> {
  try {
    const state = await planFor(env, userId);
    return { state, cutoff: memoryCutoff(env, state.limits), edge: memoryEdge(state.limits) };
  } catch (e) {
    planCheckFailed(env, userId, surface, e, "open");
    return { state: null, cutoff: null, edge: null };
  }
}

/// No window: what a read gets when no plan applies.
export const NO_MEMORY: Memory = { state: null, cutoff: null, edge: null };

/// Keeps the items the plan remembers. `at` gives an item's moment (an ISO
/// date or time); an item with no moment is always kept (an open task).
export function remember<T>(
  env: Env,
  userId: string,
  surface: string,
  memory: Memory,
  items: T[],
  at: (item: T) => string | null | undefined,
): { kept: T[]; hidden: number } {
  const older = (item: T, edge: string) => {
    const when = at(item);
    return typeof when === "string" && when.length > 0 && when < edge;
  };
  if (memory.cutoff === null) {
    if (memory.state && memory.edge !== null && items.some((i) => older(i, memory.edge!))) {
      decide(env, userId, surface, memory.state, { limit: "memoryDays", upsell: "history_edge" });
    }
    return { kept: items, hidden: 0 };
  }
  const kept = items.filter((i) => !older(i, memory.cutoff!));
  return { kept, hidden: items.length - kept.length };
}

/// What a read adds when the window hid something, so the agent can tell the
/// person: the count, the window, and the upsell line (none on Pro).
export function memoryNote(memory: Memory, hidden: number): Record<string, unknown> {
  if (hidden <= 0 || !memory.state) return {};
  const upsell = historyEdgeUpsell(memory.state, hidden);
  return {
    hiddenOlder: hidden,
    memoryDays: memory.state.limits.memoryDays,
    ...(upsell ? { memory: upsellLine(upsell) } : {}),
  };
}

/// True when a finished task or project is older than the window. Open items
/// are never hidden.
export function isForgotten(memory: Memory, completedAt: string | null | undefined): boolean {
  return memory.cutoff !== null && typeof completedAt === "string" && completedAt.length > 0 && completedAt < memory.cutoff;
}

/// One read's window with what `remember` needs to log, passed down to the
/// shared read functions (`listTasks`, `searchTasks`). Absent: no window.
export interface MemoryRead {
  env: Env;
  userId: string;
  memory: Memory;
}

export async function memoryRead(env: Env, userId: string, surface: string): Promise<MemoryRead> {
  return { env, userId, memory: await memoryFor(env, userId, surface) };
}

export function forget<T>(
  read: MemoryRead | undefined,
  surface: string,
  items: T[],
  at: (item: T) => string | null | undefined,
): { kept: T[]; hidden: number } {
  return read ? remember(read.env, read.userId, surface, read.memory, items, at) : { kept: items, hidden: 0 };
}

export function forgetNote(read: MemoryRead | undefined, hidden: number): Record<string, unknown> {
  return read ? memoryNote(read.memory, hidden) : {};
}
