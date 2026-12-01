// The once-a-day Today settle-in (docs/TODAY_SETTLE_IN_SPEC.md): the first
// time the app opens on a calendar day, the Today rows rise and fade into
// place one after another. A port of SeptenaCore/TodaySettleIn.swift, so the
// rules on web are the same as on Apple. No React here; the DOM part is
// `playTodaySettleIn`.

import { DESIGN_TOKENS } from "./generated/registries.ts";

export const TODAY_SETTLE_IN = DESIGN_TOKENS.motion.todaySettleIn;

/** Device-local key with the YYYY-MM-DD day on which the settle-in last played. Not synced. */
export const TODAY_SETTLE_IN_LAST_DAY_KEY = "septena.ui.todaySettleInLastDay";

/** The part of `Storage` the budget uses. Tests pass a plain object. */
export interface SettleInDayStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Start delay of the row at `index` in display order: the first `maxRows` step, the rest start together. */
export function settleInDelayMs(index: number): number {
  return Math.min(Math.max(index, 0), TODAY_SETTLE_IN.maxRows) * TODAY_SETTLE_IN.staggerMs;
}

function hasPlayed(today: string, store: SettleInDayStore | null): boolean {
  if (!store) return false;
  try {
    return store.getItem(TODAY_SETTLE_IN_LAST_DAY_KEY) === today;
  } catch {
    return false;
  }
}

function markPlayed(today: string, store: SettleInDayStore | null): void {
  if (!store) return;
  try {
    store.setItem(TODAY_SETTLE_IN_LAST_DAY_KEY, today);
  } catch {
    // Storage is blocked: the settle-in can play again this day. Accept that.
  }
}

export interface SettleInObservation {
  now: number;
  isToday: boolean;
  rowCount: number;
  reduceMotion: boolean;
  today: string;
  store: SettleInDayStore | null;
}

/** Arm on app open, consume when the Today rows are ready. Only an open arms it, so a list switch never plays. */
export class TodaySettleInGate {
  private armedAt: number | null = null;

  /** The app opened: page load, or the tab came back into view. */
  arm(now: number): void {
    this.armedAt = now;
  }

  disarm(): void {
    this.armedAt = null;
  }

  get isArmed(): boolean {
    return this.armedAt !== null;
  }

  /**
   * True when the settle-in plays now; it then spends the day's budget. A list
   * other than Today, Reduce Motion or an expired arm disarms. An empty Today
   * keeps the arm: the rows can still be loading.
   */
  consume(o: SettleInObservation): boolean {
    if (this.armedAt === null) return false;
    if (!o.isToday || o.reduceMotion || o.now - this.armedAt > TODAY_SETTLE_IN.armMs) {
      this.armedAt = null;
      return false;
    }
    if (o.rowCount === 0) return false;
    this.armedAt = null;
    if (hasPlayed(o.today, o.store)) return false;
    markPlayed(o.today, o.store);
    return true;
  }
}

/**
 * Play the settle-in on `rows` (in display order). Rows below the window
 * start with the last staggered row; they are off screen anyway. The
 * animation only fills backwards, so the rows keep their own styles after it.
 */
export function playTodaySettleIn(rows: readonly HTMLElement[]): Animation[] {
  const out: Animation[] = [];
  rows.forEach((el, index) => {
    if (typeof el.animate !== "function") return;
    out.push(
      el.animate(
        [
          { opacity: 0, transform: `translateY(${TODAY_SETTLE_IN.riseDistance}px)` },
          { opacity: 1, transform: "translateY(0)" },
        ],
        {
          duration: TODAY_SETTLE_IN.durationMs,
          delay: settleInDelayMs(index),
          easing: "cubic-bezier(0.2, 0.8, 0.2, 1)",
          fill: "backwards",
        },
      ),
    );
  });
  return out;
}
