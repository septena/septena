// Inbox zero motion: trigger, once-a-day budget and interruption state
// (docs/INBOX_ZERO_MOTION_SPEC.md §2, §2a, §5, §6). A port of
// SeptenaCore/InboxZeroMotion.swift `InboxZeroMotionTracker`, so the rules on
// web are the same as on Apple. No React and no DOM here: the caller passes
// the storage.

import { DESIGN_TOKENS, SETTINGS_REGISTRY } from "./generated/registries.ts";

/** Device-local key with the YYYY-MM-DD day on which the motion last started (§2a). */
export const INBOX_ZERO_LAST_DAY_KEY = "septena.ui.inboxZeroMotionLastDay";

/** How long the check mark holds before the empty tray (§3, `registry/tokens.json`). */
export const INBOX_ZERO_HOLD_MS = DESIGN_TOKENS.motion.inboxZero.holdMs;

/** Screen-reader text for every trigger, also when the motion does not play (§6). */
export const INBOX_ZERO_ANNOUNCEMENT = "Inbox clear";

export const INBOX_ZERO_SETTING = SETTINGS_REGISTRY.keys.inboxZeroMotionEnabled;

/** The part of `Storage` the budget uses. Tests pass a plain object. */
export interface DayStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** True when the budget for `today` is spent on this browser. A storage error counts as not spent. */
export function hasPlayedToday(today: string, store: DayStore | null): boolean {
  if (!store) return false;
  try {
    return store.getItem(INBOX_ZERO_LAST_DAY_KEY) === today;
  } catch {
    return false;
  }
}

/** Spend the budget for `today`. A run that undo cancels still counts (§2a). */
export function markPlayedToday(today: string, store: DayStore | null): void {
  if (!store) return;
  try {
    store.setItem(INBOX_ZERO_LAST_DAY_KEY, today);
  } catch {
    // Storage is blocked: the motion can play again this day. Accept that.
  }
}

export type InboxZeroPhase = "idle" | "checkmark";

export interface InboxZeroOutcome {
  /** Start the tray → check mark → empty tray motion. */
  playVisualMotion: boolean;
  /** Announce `INBOX_ZERO_ANNOUNCEMENT`. True each time §2 fires. */
  announce: boolean;
  /** Stop a running motion now (undo, new capture, leaving Today; §5). */
  cancelInFlightMotion: boolean;
}

export interface InboxZeroObservation {
  isToday: boolean;
  inboxIds: ReadonlySet<string>;
  tagFilterActive: boolean;
  isCollapsed: boolean;
  today: string;
  settingEnabled: boolean;
  reduceMotion: boolean;
  store: DayStore | null;
}

function emptyOutcome(): InboxZeroOutcome {
  return { playVisualMotion: false, announce: false, cancelInFlightMotion: false };
}

/**
 * Trigger state machine. Record a gesture at each user gesture site with the
 * row ids, then call `observe` with the Inbox ids each time the list changes.
 * A count change alone never fires: sync, load and filter changes have no
 * recorded gesture.
 */
export class InboxZeroMotionTracker {
  phase: InboxZeroPhase = "idle";
  private lastObservedCount: number | null = null;
  private lastObservedIds = new Set<string>();
  private pendingGestureIds = new Set<string>();
  private suppressedByDayFlourish = false;

  /**
   * A user gesture on rows (complete, cancel, move or file, move to Today,
   * schedule, delete). Only ids now in the Inbox are kept. Pass
   * `clearedTodayArc` when the same gesture also plays the day-cleared burst:
   * then only the burst plays (§2).
   */
  recordGesture(itemIds: readonly string[], clearedTodayArc = false): void {
    const matched = itemIds.filter((id) => this.lastObservedIds.has(id));
    if (matched.length > 0) {
      for (const id of matched) this.pendingGestureIds.add(id);
      if (clearedTodayArc) this.suppressedByDayFlourish = true;
    } else if (clearedTodayArc && this.pendingGestureIds.size > 0) {
      this.suppressedByDayFlourish = true;
    }
  }

  /** Drop recorded ids, for example when the user reopens a row while it settles. */
  cancelGesture(itemIds: readonly string[]): void {
    for (const id of itemIds) this.pendingGestureIds.delete(id);
    if (this.pendingGestureIds.size === 0) this.suppressedByDayFlourish = false;
  }

  private keepPendingIn(ids: ReadonlySet<string>): void {
    for (const id of [...this.pendingGestureIds]) if (!ids.has(id)) this.pendingGestureIds.delete(id);
    if (this.pendingGestureIds.size === 0) this.suppressedByDayFlourish = false;
  }

  private clearPending(): void {
    this.pendingGestureIds.clear();
    this.suppressedByDayFlourish = false;
  }

  private remember(ids: ReadonlySet<string>): void {
    this.lastObservedCount = ids.size;
    this.lastObservedIds = new Set(ids);
  }

  observe(o: InboxZeroObservation): InboxZeroOutcome {
    const outcome = emptyOutcome();

    // §2 item 1 and §5: only on Today. Leaving Today drops a running motion.
    if (!o.isToday) {
      if (this.phase === "checkmark") {
        this.phase = "idle";
        outcome.cancelInFlightMotion = true;
      }
      this.lastObservedCount = null;
      this.lastObservedIds = new Set();
      this.clearPending();
      return outcome;
    }

    const newCount = o.inboxIds.size;

    // §5: a row that comes back during the motion stops it, with no reverse animation.
    if (this.phase === "checkmark" && newCount >= 1) {
      this.phase = "idle";
      outcome.cancelInFlightMotion = true;
      this.remember(o.inboxIds);
      this.keepPendingIn(o.inboxIds);
      return outcome;
    }

    // §2: the first look after load or a filter switch never fires.
    const previousCount = this.lastObservedCount;
    if (previousCount === null) {
      this.remember(o.inboxIds);
      this.clearPending();
      return outcome;
    }

    // §2: a tag filter hides rows, so 0 rows does not mean Inbox zero.
    if (o.tagFilterActive) {
      this.remember(o.inboxIds);
      if (newCount === 0) this.clearPending();
      else this.keepPendingIn(o.inboxIds);
      return outcome;
    }

    if (previousCount >= 1 && newCount === 0) {
      const eligible = this.pendingGestureIds.size > 0 && !o.isCollapsed && !this.suppressedByDayFlourish;
      this.remember(o.inboxIds);
      this.clearPending();
      if (!eligible) return outcome;

      outcome.announce = true;
      if (o.settingEnabled && !hasPlayedToday(o.today, o.store)) {
        markPlayedToday(o.today, o.store);
        if (!o.reduceMotion) {
          outcome.playVisualMotion = true;
          this.phase = "checkmark";
        }
      }
      return outcome;
    }

    this.remember(o.inboxIds);
    // Keep rows that still settle in the Inbox armed until they leave.
    this.keepPendingIn(o.inboxIds);
    return outcome;
  }

  /** The hold ended: the header shows the empty tray and then leaves. */
  finishMotion(): void {
    this.phase = "idle";
  }

  /** Stop a running motion now. Returns true when one ran. */
  cancelMotion(): boolean {
    this.clearPending();
    if (this.phase === "checkmark") {
      this.phase = "idle";
      return true;
    }
    return false;
  }
}
