// Level offers (ADR 0098, docs/AGENT_PERMISSIONS_SPEC.md §10): when an agent's
// record earns it, the person gets one offer to move it one level up, or one
// level down. Only the person's answer changes a level.
//
// The record is the connection's `work` counts (agentOutcomes.ts) and its held
// changes. A row here holds ids, a direction, a count and times: never a
// title, a text or a task. An agent never reads this table: `list` feeds the
// app's pull alone.

import { AGENT_ACCESS } from "../generated/registries.js";
import { CUSTOM_LEVEL, LEVEL_IDS, levelOf, parseAccess } from "./agentAccess.js";
import type { OutcomeBook, WorkDay } from "./agentOutcomes.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const BAR = AGENT_ACCESS.offer.bar;
const QUIET_MS = BAR.quietDays * DAY_MS;

export type OfferDirection = "up" | "down";
export type OfferAnswer = "allow" | "not_now";

/// One offer as the apps get it (`levelOffers` on a pull). The words come
/// from registry/agent-access.json `offer`.
export interface LevelOffer {
  id: string;
  connection: string;
  agent: string;
  direction: OfferDirection;
  /// The level now, and the level after Allow.
  from: string;
  to: string;
  /// Up: changes in `days` days. Down: undone changes in `days` days.
  count: number;
  days: number;
  at: string;
}

type OfferRow = {
  familyId: string; offerId: string | null; direction: OfferDirection | null; fromLevel: string | null; count: number;
  state: "open" | "allowed" | "not_now" | "closed"; offeredAt: number; answeredAt: number; setAt: number;
  since: string | null; base: string | null; shown: string | null;
};
type Connection = { familyId: string; name: string; scope: string; access: string | null; paused?: boolean };

const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/// The level one step from `level`, or null at the end of the ladder and for
/// Custom, which the person chose by hand.
export function nextLevel(level: string, direction: OfferDirection): string | null {
  const i = LEVEL_IDS.indexOf(level);
  if (level === CUSTOM_LEVEL || i < 0) return null;
  return LEVEL_IDS[direction === "up" ? i + 1 : i - 1] ?? null;
}

/// What a record earns today, or null. `unapplied`: held changes of the last
/// 30 days that the person did not apply. Undos ask for less access, so down
/// goes first.
export function earned(days: readonly WorkDay[], unapplied: number, now: number): { direction: OfferDirection; count: number } | null {
  // UTC days, today included. What blocks an offer up counts one day longer:
  // an undo must be more than `upDays` days old.
  const sum = (key: "changed" | "undone" | "sent_back" | "held_dismissed", back: number) =>
    days.reduce((n, d) => (d.day >= dayOf(now - back * DAY_MS) ? n + d[key] : n), 0);
  const undone = sum("undone", BAR.downDays - 1);
  if (undone >= BAR.downUndos) return { direction: "down", count: undone };
  const changed = sum("changed", BAR.upDays - 1);
  const blocked = unapplied + sum("undone", BAR.upDays) + sum("sent_back", BAR.upDays) + sum("held_dismissed", BAR.upDays);
  return changed >= BAR.upChanges && blocked === 0 ? { direction: "up", count: changed } : null;
}

export class LevelOffers {
  private sql: SqlStorage;
  private outcomes: OutcomeBook;

  constructor(sql: SqlStorage, outcomes: OutcomeBook) {
    this.sql = sql;
    this.outcomes = outcomes;
  }

  migrate(): void {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS agent_level_offers (
      familyId TEXT PRIMARY KEY, offerId TEXT, direction TEXT, fromLevel TEXT, count INTEGER NOT NULL DEFAULT 0,
      state TEXT NOT NULL DEFAULT 'closed', offeredAt INTEGER NOT NULL DEFAULT 0, answeredAt INTEGER NOT NULL DEFAULT 0,
      setAt INTEGER NOT NULL DEFAULT 0, since TEXT, base TEXT, shown TEXT
    )`);
  }

  /// The offers a person sees now, oldest first.
  list(): LevelOffer[] {
    return this.sql.exec<{ shown: string }>(
      "SELECT shown FROM agent_level_offers WHERE shown IS NOT NULL ORDER BY offeredAt, familyId",
    ).toArray().map((r) => JSON.parse(r.shown) as LevelOffer);
  }

  /// Brings every offer up to date. `connections`: the live ones. `recount`:
  /// the daily run, which also moves an open offer's count (a change alone
  /// must not send every device a new row). The row of a connection that ended
  /// goes. True when `list` changed.
  refresh(connections: Connection[], paused: boolean, now: number, recount = false): boolean {
    const before = JSON.stringify(this.list());
    this.sql.exec("DELETE FROM agent_level_offers WHERE familyId NOT IN (SELECT familyId FROM connections)");
    this.sql.exec("UPDATE agent_level_offers SET shown = NULL WHERE shown IS NOT NULL AND familyId NOT IN (SELECT value FROM json_each(?))",
      JSON.stringify(connections.map((c) => c.familyId)));
    for (const c of connections) this.refreshOne(c, paused, now, recount);
    return JSON.stringify(this.list()) !== before;
  }

  private refreshOne(c: Connection, paused: boolean, now: number, recount: boolean): void {
    const row = this.row(c.familyId);
    const level = levelOf(parseAccess(c.access).states);
    const found = paused || c.paused || level === CUSTOM_LEVEL ? null : this.earnedBy(c, row, now);
    const hide = () => {
      if (row?.shown) this.sql.exec("UPDATE agent_level_offers SET shown = NULL WHERE familyId = ?", c.familyId);
    };
    if (!found) return hide();
    const { direction } = found;
    let offer = row?.state === "open" && row.direction === direction && row.fromLevel === level ? row : null;
    if (!offer) {
      // At most one offer per agent in 30 days, up or down, and Not now is
      // quiet for as long. A level the person set by hand is not raised soon.
      if (row && now - Math.max(row.offeredAt, row.answeredAt) < QUIET_MS) return hide();
      if (direction === "up" && row && now - row.setAt < QUIET_MS) return hide();
      this.touch(c.familyId);
      this.sql.exec(
        "UPDATE agent_level_offers SET offerId = ?, direction = ?, fromLevel = ?, count = ?, state = 'open', offeredAt = ?, answeredAt = 0, shown = NULL WHERE familyId = ?",
        crypto.randomUUID(), direction, level, found.count, now, c.familyId,
      );
      offer = this.row(c.familyId)!;
    }
    const count = recount ? found.count : offer.count;
    const shown: LevelOffer = {
      id: offer.offerId!, connection: c.familyId, agent: c.name, direction, from: level, to: nextLevel(level, direction)!,
      count, days: direction === "up" ? BAR.upDays : BAR.downDays, at: new Date(offer.offeredAt).toISOString(),
    };
    this.sql.exec("UPDATE agent_level_offers SET count = ?, shown = ? WHERE familyId = ?", count, JSON.stringify(shown), c.familyId);
  }

  /// What this connection's own record earns at its level, or null.
  private earnedBy(c: Connection, row: OfferRow | null, now: number): { direction: OfferDirection; count: number } | null {
    const oldest = new Date(now - BAR.upDays * DAY_MS).toISOString();
    const unapplied = this.sql.exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM pending_changes WHERE familyId = ? AND state != 'applied' AND COALESCE(settledAt, at) >= ?", c.familyId, oldest,
    ).one().n;
    const found = earned(this.ownDays(c.familyId, row, now), Number(unapplied), now);
    if (!found || !nextLevel(levelOf(parseAccess(c.access).states), found.direction)) return null;
    // A read-only pairing changes nothing at any level.
    if (found.direction === "up" && !c.scope.split(" ").includes("tasks:write")) return null;
    return found;
  }

  /// The counts of this connection alone. Pairing again moves the old rows
  /// here (ADR 0099); an offer never rests on them (#1826).
  private ownDays(familyId: string, row: OfferRow | null, now: number): WorkDay[] {
    const days = this.outcomes.workDays(familyId, now);
    if (!row?.since) return days;
    const base = row.base ? (JSON.parse(row.base) as WorkDay) : null;
    return days.filter((d) => d.day >= row.since!).map((d) => {
      if (d.day !== row.since || !base) return d;
      const own = { ...d };
      for (const [k, n] of Object.entries(base)) if (typeof n === "number") own[k as "changed"] = Math.max(0, own[k as "changed"] - n);
      return own;
    });
  }

  /// The person's answer. `allowed` tells the caller to set the level `to`.
  /// The same answer twice is one answer.
  answer(c: Connection, offerId: string, answer: OfferAnswer, paused: boolean, now: number):
    { status: "allowed"; to: string } | { status: "done" | "expired" | "paused" } {
    const row = this.row(c.familyId);
    if (!row || row.offerId !== offerId) return { status: "expired" };
    if (row.state !== "open") return { status: row.state === (answer === "allow" ? "allowed" : "not_now") ? "done" : "expired" };
    if (answer === "not_now") {
      this.close(c.familyId, "not_now", now);
      return { status: "done" };
    }
    if (paused || c.paused) return { status: "paused" };
    const level = levelOf(parseAccess(c.access).states);
    if (level !== row.fromLevel || this.earnedBy(c, row, now)?.direction !== row.direction) return { status: "expired" };
    this.close(c.familyId, "allowed", now);
    return { status: "allowed", to: nextLevel(level, row.direction!)! };
  }

  // `refresh` alone writes `shown`, so it knows what the apps have to pull.
  // Every write below is followed by one.

  /// The person set the level by hand: that is newer than any offer.
  handSet(familyId: string, now: number): void {
    this.touch(familyId);
    this.sql.exec("UPDATE agent_level_offers SET setAt = ?, state = 'closed' WHERE familyId = ?", now, familyId);
  }

  /// The client paired again. Its open offer ends with its old record; the 30
  /// quiet days carry over, since it is the same agent. Call it after the
  /// outcome rows moved, with what the new connection had counted before.
  move(to: string, from: string[], own: WorkDay[], now: number): void {
    if (this.row(to)?.since) return;
    const day = dayOf(now);
    const all = this.outcomes.workDays(to, now).find((d) => d.day === day);
    const mine = own.find((d) => d.day === day);
    const base = all ? { ...all } : null;
    if (base && mine) for (const [k, n] of Object.entries(mine)) if (typeof n === "number") base[k as "changed"] -= n;
    const last = { offeredAt: 0, answeredAt: 0, setAt: 0 };
    for (const old of from) {
      const row = old === to ? null : this.row(old);
      if (!row) continue;
      for (const k of ["offeredAt", "answeredAt", "setAt"] as const) last[k] = Math.max(last[k], row[k]);
    }
    this.touch(to);
    this.sql.exec("UPDATE agent_level_offers SET since = ?, base = ?, offeredAt = ?, answeredAt = ?, setAt = ?, state = 'closed' WHERE familyId = ?",
      day, base ? JSON.stringify(base) : null, last.offeredAt, last.answeredAt, last.setAt, to);
  }

  private close(familyId: string, state: "allowed" | "not_now", now: number): void {
    this.sql.exec("UPDATE agent_level_offers SET state = ?, answeredAt = ? WHERE familyId = ?", state, now, familyId);
  }

  private touch(familyId: string): void {
    this.sql.exec("INSERT OR IGNORE INTO agent_level_offers (familyId) VALUES (?)", familyId);
  }

  private row(familyId: string): OfferRow | null {
    return this.sql.exec<OfferRow>("SELECT * FROM agent_level_offers WHERE familyId = ?", familyId).toArray()[0] ?? null;
  }
}
