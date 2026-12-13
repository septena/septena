import { randomId } from "../util.js";

// The beta by invite code (ADR 0064, docs/BETA_ONBOARDING_SPEC.md). mz makes
// named codes on the admin page. A person joins on septena.app/beta with their
// email and a code; src/api/beta.ts adds them to TestFlight and writes the
// tester row here. Each tester owns one personal plan link (a Pro plan link,
// ADR 0043, one use). The thank-you follows the email: a sign-in with that
// verified email claims the link for that account, and so does a web claim
// of the link. The link's one use makes the first claim win.

export const BETA_CODE_RE = /^[A-Z0-9]{8,32}$/;
export const BETA_CODE_MAX_USES = 1000;

/// Upper case, letters and digits only. A code is an invitation, not a
/// credential: it is stored readable so the admin page can show it.
export const normalizeBetaCode = (raw: string): string => raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");

export interface BetaCodeInput {
  code: string;
  label: string;
  maxUses: number;
  endsAt: number | null;
}

export interface BetaCode extends BetaCodeInput {
  id: string;
  useCount: number;
  createdAt: number;
  closedAt: number | null;
}

/// An account in the open beta (ADR 0078): a new account with no code. It
/// gets the seeded project and the Today card, never a Pro grant or a mail.
export interface BetaOpen {
  userId: string;
  enrolledAt: number;
  seedProjectId: string | null;
  /// JSON: beta item id to the seeded task id.
  seedTaskIds: string | null;
  cardDismissedAt: number | null;
}

export type BetaPlatformChoice = "apple" | "android" | "both";

export interface BetaTester {
  email: string;
  codeId: string;
  joinedAt: number;
  ascState: "invited" | "failed";
  ascTesterId: string | null;
  /// Where the tester installs: TestFlight (`apple`), Google Play (`android`) or both.
  platform: BetaPlatformChoice;
  planLinkId: string | null;
  planLinkHash: string | null;
  grantedUserId: string | null;
  grantedAt: number | null;
  welcomeSentAt: number | null;
  checkinSentAt: number | null;
  /// The seeded "Septena beta" project (BETA_ONBOARDING_SPEC §7). Set once,
  /// when seeding starts: a deleted project never comes back.
  seededAt: number | null;
  seedProjectId: string | null;
  /// JSON: beta item id to the seeded task id.
  seedTaskIds: string | null;
  cardDismissedAt: number | null;
  /// JSON `BetaUsage`: what the account did, measured from its own data.
  usage: string | null;
  usageAt: number | null;
  /// The day-7 question (Sean Ellis): only a hash of the answer link token.
  questionSentAt: number | null;
  answerTokenHash: string | null;
  answer: BetaAnswer | null;
  answeredAt: number | null;
  /// The day-14 questions (BETA_ONBOARDING_SPEC §8): only a hash of the link token.
  storySentAt: number | null;
  storyTokenHash: string | null;
  /// The beta unsubscribe (#1569): no more check-in, question or story mail.
  mailOptOutAt: number | null;
  /// The launch (#1569): the end date written on the tester's grant, and the
  /// launch mail sent. Each is stamped per tester, so a launch that stops
  /// partway goes on at the next sweep.
  launchGrantAt: number | null;
  launchMailAt: number | null;
}

/// A tester's answers to the day-14 questions, and what may be shown of
/// them. The four answers are the tester's words. `shown` is the quote as
/// mz edits it down for the site; null shows `quote` as written.
export interface BetaStoryInput {
  usedFor: string | null;
  changed: string | null;
  almostStopped: string | null;
  quote: string | null;
  /// The tester allows the quote on septena.app. Off withdraws it.
  consent: boolean;
  name: string | null;
  nameStyle: BetaNameStyle;
  role: string | null;
}

export const BETA_NAME_STYLES = ["full", "initial", "anonymous"] as const;
export type BetaNameStyle = (typeof BETA_NAME_STYLES)[number];
export const BETA_STORY_STATUSES = ["pending", "approved", "hidden"] as const;
export type BetaStoryStatus = (typeof BETA_STORY_STATUSES)[number];

export interface BetaStory extends BetaStoryInput {
  /// Opaque and random: the site and the admin form use it, never the email.
  id: string;
  email: string;
  shown: string | null;
  status: BetaStoryStatus;
  featured: boolean;
  /// Active days in weeks 1 and 2 when the answers came in (content-free).
  activeDays: number | null;
  submittedAt: number;
  updatedAt: number;
  approvedAt: number | null;
}

/// One quote as the site shows it: no email, no private answers.
export interface PublicQuote {
  id: string;
  quote: string;
  name: string;
  role: string | null;
  featured: boolean;
  since: number;
}

/// The name a quote carries: the full name, "Ana P." or "A beta tester".
export function shownName(name: string | null, style: BetaNameStyle): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (style === "anonymous" || parts.length === 0) return "A beta tester";
  if (style === "full") return parts.join(" ");
  return parts.length === 1 ? parts[0] : `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

export const BETA_ANSWERS = ["very", "somewhat", "not"] as const;
export type BetaAnswer = (typeof BETA_ANSWERS)[number];

/// What a tester did, measured from the account's own rows (TaskStore
/// `betaUsage`), never what they wrote. Times are ms; null = not yet.
export interface BetaUsage {
  did: Record<string, number | null>;
  ticked: Record<string, boolean>;
  /// Active days (distinct UTC days with a change by the user) in weeks 1, 2
  /// and 4 after the join.
  activeDays: { w1: number; w2: number; w4: number };
  /// The third active day of week 1, null when there were fewer.
  week1ThirdDayAt: number | null;
  /// Completed agent loops (claim or work, a question answered, the hand-off accepted).
  loops: { total: number; week: number };
  /// The last 7 days.
  week: { added: number; done: number; movedToday: number };
  firstTaskAt: number | null;
  firstDoneAt: number | null;
}

/// The earlier time of two, null when both are null.
const earliest = (a: number | null | undefined, b: number | null | undefined): number | null =>
  a == null ? (b ?? null) : b == null ? a : Math.min(a, b);

/// A new measurement over the stored one: a first time never moves later and
/// never goes away (a deleted device or agent still counts), the rest is the
/// new reading.
export function mergeUsage(old: BetaUsage | null, next: BetaUsage): BetaUsage {
  if (!old) return next;
  const did: Record<string, number | null> = {};
  for (const id of new Set([...Object.keys(old.did), ...Object.keys(next.did)])) did[id] = earliest(old.did[id], next.did[id]);
  return {
    ...next,
    did,
    activeDays: {
      w1: Math.max(old.activeDays.w1, next.activeDays.w1),
      w2: Math.max(old.activeDays.w2, next.activeDays.w2),
      w4: Math.max(old.activeDays.w4, next.activeDays.w4),
    },
    week1ThirdDayAt: earliest(old.week1ThirdDayAt, next.week1ThirdDayAt),
    loops: { total: Math.max(old.loops.total, next.loops.total), week: next.loops.week },
    firstTaskAt: earliest(old.firstTaskAt, next.firstTaskAt),
    firstDoneAt: earliest(old.firstDoneAt, next.firstDoneAt),
  };
}

export const parseUsage = (raw: string | null): BetaUsage | null => {
  if (!raw) return null;
  try { return JSON.parse(raw) as BetaUsage; } catch { return null; }
};

export type BetaJoinStart =
  | { ok: true; state: "new"; codeId: string; codeLabel: string }
  | { ok: true; state: "already_joined"; tester: BetaTester }
  | { ok: false };

const CODE_COLS = "id, code, label, maxUses, useCount, endsAt, createdAt, closedAt";
const TESTER_COLS = "email, codeId, joinedAt, ascState, ascTesterId, platform, planLinkId, planLinkHash, grantedUserId, grantedAt, welcomeSentAt, checkinSentAt, "
  + "seededAt, seedProjectId, seedTaskIds, cardDismissedAt, usage, usageAt, questionSentAt, answerTokenHash, answer, answeredAt, storySentAt, storyTokenHash, mailOptOutAt, launchGrantAt, launchMailAt";
const STORY_COLS = "id, email, usedFor, changed, almostStopped, quote, consent, name, nameStyle, role, shown, status, featured, activeDays, submittedAt, updatedAt, approvedAt";

/// Columns added after the table shipped (`migrate`).
const ADDED_TESTER_COLS: [string, string][] = [
  ["seededAt", "INTEGER"], ["seedProjectId", "TEXT"], ["seedTaskIds", "TEXT"], ["cardDismissedAt", "INTEGER"],
  ["usage", "TEXT"], ["usageAt", "INTEGER"], ["questionSentAt", "INTEGER"], ["answerTokenHash", "TEXT"],
  ["answer", "TEXT"], ["answeredAt", "INTEGER"], ["storySentAt", "INTEGER"], ["storyTokenHash", "TEXT"],
  ["platform", "TEXT NOT NULL DEFAULT 'apple'"],
  ["mailOptOutAt", "INTEGER"], ["launchGrantAt", "INTEGER"], ["launchMailAt", "INTEGER"],
];

const mergePlatform = (had: BetaTester, platform: "apple" | "android"): BetaPlatformChoice =>
  had.ascState === "failed" || had.platform === platform ? platform : "both";

const storyRow = (r: Record<string, SqlStorageValue>): BetaStory =>
  ({ ...r, consent: r.consent === 1, featured: r.featured === 1 }) as unknown as BetaStory;

export class BetaInvites {
  private sql: SqlStorage;

  constructor(sql: SqlStorage) {
    this.sql = sql;
  }

  migrate(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS beta_codes (
        id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, label TEXT NOT NULL,
        maxUses INTEGER NOT NULL, useCount INTEGER NOT NULL DEFAULT 0,
        endsAt INTEGER, createdAt INTEGER NOT NULL, closedAt INTEGER
      );
      CREATE TABLE IF NOT EXISTS beta_testers (
        email TEXT PRIMARY KEY, codeId TEXT NOT NULL, joinedAt INTEGER NOT NULL,
        ascState TEXT NOT NULL, ascTesterId TEXT,
        planLinkId TEXT, planLinkHash TEXT,
        grantedUserId TEXT, grantedAt INTEGER,
        welcomeSentAt INTEGER, checkinSentAt INTEGER
      );
      CREATE INDEX IF NOT EXISTS beta_testers_link ON beta_testers(planLinkId);
      CREATE TABLE IF NOT EXISTS beta_settings (key TEXT PRIMARY KEY, value INTEGER);
      CREATE TABLE IF NOT EXISTS beta_progress (
        userId TEXT NOT NULL, key TEXT NOT NULL, at INTEGER NOT NULL,
        PRIMARY KEY (userId, key)
      );
      CREATE INDEX IF NOT EXISTS beta_testers_user ON beta_testers(grantedUserId);
      CREATE TABLE IF NOT EXISTS beta_stories (
        email TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, usedFor TEXT, changed TEXT, almostStopped TEXT, quote TEXT,
        consent INTEGER NOT NULL DEFAULT 0, name TEXT, nameStyle TEXT NOT NULL DEFAULT 'initial', role TEXT,
        shown TEXT, status TEXT NOT NULL DEFAULT 'pending', featured INTEGER NOT NULL DEFAULT 0,
        activeDays INTEGER, submittedAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, approvedAt INTEGER
      );
      CREATE TABLE IF NOT EXISTS beta_open (
        userId TEXT PRIMARY KEY, enrolledAt INTEGER NOT NULL,
        seedProjectId TEXT, seedTaskIds TEXT, cardDismissedAt INTEGER
      );
    `);
    const have = new Set(this.sql.exec<{ name: string }>("PRAGMA table_info(beta_testers)").toArray().map((r) => r.name));
    for (const [name, type] of ADDED_TESTER_COLS) if (!have.has(name)) this.sql.exec(`ALTER TABLE beta_testers ADD COLUMN ${name} ${type}`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS beta_testers_answer ON beta_testers(answerTokenHash)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS beta_testers_story ON beta_testers(storyTokenHash)");
    // The first in-app checklist screen went (the seeded project replaced
    // it). Its one value that still mattered, the closed welcome card, moved
    // to the tester row; its old rows went once. Since ADR 0079 the table
    // holds the hand ticks of the Beta page (key = item id).
    if (!have.has("cardDismissedAt")) {
      this.sql.exec(`UPDATE beta_testers SET cardDismissedAt = (SELECT at FROM beta_progress p WHERE p.userId = beta_testers.grantedUserId AND p.key = '_card')
        WHERE grantedUserId IS NOT NULL`);
      this.sql.exec("DELETE FROM beta_progress");
    }
  }

  private codeRow(column: "id" | "code", value: string): BetaCode | null {
    const r = this.sql.exec(`SELECT ${CODE_COLS} FROM beta_codes WHERE ${column} = ?`, value).toArray()[0];
    return r ? { ...r } as unknown as BetaCode : null;
  }

  tester(email: string): BetaTester | null {
    const r = this.sql.exec(`SELECT ${TESTER_COLS} FROM beta_testers WHERE email = ?`, email).toArray()[0];
    return r ? { ...r } as unknown as BetaTester : null;
  }

  testerForLink(linkId: string): BetaTester | null {
    const r = this.sql.exec(`SELECT ${TESTER_COLS} FROM beta_testers WHERE planLinkId = ?`, linkId).toArray()[0];
    return r ? { ...r } as unknown as BetaTester : null;
  }

  /// Null when the code text is taken.
  createCode(input: BetaCodeInput, now: number): BetaCode | null {
    if (this.codeRow("code", input.code)) return null;
    const id = `beta-${randomId(10).toLowerCase().replace(/[^a-z0-9]/g, "0")}`;
    this.sql.exec(
      "INSERT INTO beta_codes (id, code, label, maxUses, endsAt, createdAt) VALUES (?, ?, ?, ?, ?, ?)",
      id, input.code, input.label, input.maxUses, input.endsAt, now,
    );
    return this.codeRow("id", id);
  }

  listCodes(): BetaCode[] {
    return this.sql.exec(`SELECT ${CODE_COLS} FROM beta_codes ORDER BY createdAt DESC, id`).toArray()
      .map((r) => ({ ...r }) as unknown as BetaCode);
  }

  /// Per code: joined, and joined with the grant on an account.
  codeCounts(): Map<string, { joined: number; granted: number }> {
    const out = new Map<string, { joined: number; granted: number }>();
    for (const r of this.sql.exec<{ codeId: string; joined: number; granted: number }>(
      "SELECT codeId, COUNT(*) AS joined, COUNT(grantedUserId) AS granted FROM beta_testers WHERE ascState = 'invited' GROUP BY codeId",
    ).toArray()) out.set(r.codeId, { joined: r.joined, granted: r.granted });
    return out;
  }

  closeCode(id: string, now: number): boolean {
    if (!this.codeRow("id", id)) return false;
    this.sql.exec("UPDATE beta_codes SET closedAt = COALESCE(closedAt, ?) WHERE id = ?", now, id);
    return true;
  }

  private live(code: BetaCode | null, now: number): code is BetaCode {
    return code !== null && code.closedAt === null && (code.endsAt === null || code.endsAt > now) && code.useCount < code.maxUses;
  }

  /// The first half of a join. A tester who already joined comes back as
  /// such, with any code, so a second visit resends the invite instead of
  /// failing. A new email needs a live code; it uses the code only when the
  /// invite went through (`finishJoin`).
  startJoin(email: string, rawCode: string, now: number): BetaJoinStart {
    const had = this.tester(email);
    if (had && had.ascState === "invited") return { ok: true, state: "already_joined", tester: had };
    const code = this.codeRow("code", normalizeBetaCode(rawCode));
    if (!this.live(code, now)) return { ok: false };
    return { ok: true, state: "new", codeId: code.id, codeLabel: code.label };
  }

  /// Writes the tester. `invited` takes one use of the code; `failed` keeps
  /// the row so a retry can find it, and takes no use.
  finishJoin(email: string, codeId: string, ascState: "invited" | "failed", ascTesterId: string | null, now: number, platform: "apple" | "android" = "apple"): BetaTester {
    const had = this.tester(email);
    if (!had) {
      this.sql.exec(
        "INSERT INTO beta_testers (email, codeId, joinedAt, ascState, ascTesterId, platform) VALUES (?, ?, ?, ?, ?, ?)",
        email, codeId, now, ascState, ascTesterId, platform,
      );
    } else {
      this.sql.exec("UPDATE beta_testers SET codeId = ?, joinedAt = ?, ascState = ?, ascTesterId = COALESCE(?, ascTesterId), platform = ? WHERE email = ?",
        codeId, now, ascState, ascTesterId, mergePlatform(had, platform), email);
    }
    if (ascState === "invited" && had?.ascState !== "invited") {
      this.sql.exec("UPDATE beta_codes SET useCount = useCount + 1 WHERE id = ?", codeId);
    }
    return this.tester(email)!;
  }

  /// A tester who joined on one platform asks for the other. The join date
  /// and the code stay, so the day-4 and day-14 mails keep their timing.
  addPlatform(email: string, platform: "apple" | "android", ascTesterId: string | null): BetaTester | null {
    const had = this.tester(email);
    if (!had) return null;
    this.sql.exec("UPDATE beta_testers SET platform = ?, ascTesterId = COALESCE(?, ascTesterId) WHERE email = ?",
      mergePlatform(had, platform), ascTesterId, email);
    return this.tester(email);
  }

  setPlanLink(email: string, linkId: string, linkHash: string): void {
    this.sql.exec("UPDATE beta_testers SET planLinkId = ?, planLinkHash = ? WHERE email = ? AND planLinkId IS NULL", linkId, linkHash, email);
  }

  /// The first account wins. Later calls keep the first.
  noteGranted(email: string, userId: string, now: number): void {
    this.sql.exec("UPDATE beta_testers SET grantedUserId = ?, grantedAt = ? WHERE email = ? AND grantedUserId IS NULL", userId, now, email);
  }

  noteWelcome(email: string, now: number): void {
    this.sql.exec("UPDATE beta_testers SET welcomeSentAt = ? WHERE email = ?", now, email);
  }

  /// Testers whose check-in is due: invited, joined before `joinedBefore`,
  /// no check-in yet. Marks them sent in the same step, so two sweeps never
  /// send twice.
  takeCheckinsDue(joinedBefore: number, now: number, limit = 50): BetaTester[] {
    const due = this.sql.exec(
      `SELECT ${TESTER_COLS} FROM beta_testers WHERE ascState = 'invited' AND checkinSentAt IS NULL AND mailOptOutAt IS NULL AND joinedAt < ? ORDER BY joinedAt LIMIT ?`,
      joinedBefore, limit,
    ).toArray().map((r) => ({ ...r }) as unknown as BetaTester);
    for (const t of due) this.sql.exec("UPDATE beta_testers SET checkinSentAt = ? WHERE email = ?", now, t.email);
    return due;
  }

  /// Every invited tester (the launch mail and the launch end date).
  invited(): BetaTester[] {
    return this.sql.exec(`SELECT ${TESTER_COLS} FROM beta_testers WHERE ascState = 'invited' ORDER BY joinedAt`).toArray()
      .map((r) => ({ ...r }) as unknown as BetaTester);
  }

  /// The beta unsubscribe. False when the address is no tester's.
  optOut(email: string, now: number): boolean {
    return this.sql.exec("UPDATE beta_testers SET mailOptOutAt = COALESCE(mailOptOutAt, ?) WHERE email = ?", now, email).rowsWritten > 0;
  }

  /// Testers who joined before the launch and still need the launch mail.
  launchMailsDue(limit = 100): BetaTester[] {
    const at = this.launchAt();
    if (at === null) return [];
    return this.sql.exec(
      `SELECT ${TESTER_COLS} FROM beta_testers WHERE ascState = 'invited' AND launchMailAt IS NULL AND joinedAt <= ? ORDER BY joinedAt LIMIT ?`, at, limit,
    ).toArray().map((r) => ({ ...r }) as unknown as BetaTester);
  }

  /// Testers who joined before the launch and whose grant needs the end date.
  launchGrantsDue(limit = 100): BetaTester[] {
    const at = this.launchAt();
    if (at === null) return [];
    return this.sql.exec(
      `SELECT ${TESTER_COLS} FROM beta_testers WHERE planLinkId IS NOT NULL AND launchGrantAt IS NULL AND joinedAt <= ? ORDER BY joinedAt LIMIT ?`, at, limit,
    ).toArray().map((r) => ({ ...r }) as unknown as BetaTester);
  }

  noteLaunch(email: string, field: "launchGrantAt" | "launchMailAt", now: number): void {
    this.sql.exec(`UPDATE beta_testers SET ${field} = ? WHERE email = ?`, now, email);
  }

  planLinkIds(): string[] {
    return this.sql.exec<{ planLinkId: string }>("SELECT planLinkId FROM beta_testers WHERE planLinkId IS NOT NULL").toArray().map((r) => r.planLinkId);
  }

  launchAt(): number | null {
    const r = this.sql.exec<{ value: number | null }>("SELECT value FROM beta_settings WHERE key = 'launchAt'").toArray()[0];
    return r?.value ?? null;
  }

  setLaunchAt(at: number): void {
    this.sql.exec("INSERT INTO beta_settings (key, value) VALUES ('launchAt', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", at);
  }

  /// The tester whose Pro is on this account: what makes an account a beta
  /// account in the app.
  testerForUser(userId: string): BetaTester | null {
    const r = this.sql.exec(`SELECT ${TESTER_COLS} FROM beta_testers WHERE grantedUserId = ?`, userId).toArray()[0];
    return r ? { ...r } as unknown as BetaTester : null;
  }

  /// Starts seeding the account's beta project, once: answers the tester
  /// when this call took the seed, null when the account is not a tester's
  /// or was seeded before (even when that project was deleted since).
  takeSeed(userId: string, now: number): BetaTester | null {
    const t = this.testerForUser(userId);
    if (!t || t.seededAt !== null) return null;
    // An account from the open beta (ADR 0078) that a code reaches later
    // already holds the project: the tester row takes it over, no second one.
    const open = this.openForUser(userId);
    if (open) {
      this.sql.exec("UPDATE beta_testers SET seededAt = ?, seedProjectId = ?, seedTaskIds = ?, cardDismissedAt = COALESCE(cardDismissedAt, ?) WHERE email = ?",
        now, open.seedProjectId, open.seedTaskIds, open.cardDismissedAt, t.email);
      this.sql.exec("DELETE FROM beta_open WHERE userId = ?", userId);
      return null;
    }
    this.sql.exec("UPDATE beta_testers SET seededAt = ? WHERE email = ? AND seededAt IS NULL", now, t.email);
    return this.tester(t.email);
  }

  finishSeed(email: string, projectId: string, taskIds: Record<string, string>): void {
    this.sql.exec("UPDATE beta_testers SET seedProjectId = ?, seedTaskIds = ? WHERE email = ?", projectId, JSON.stringify(taskIds), email);
  }

  /// The seed failed before it wrote anything: a later call tries again.
  dropSeed(email: string): void {
    this.sql.exec("UPDATE beta_testers SET seededAt = NULL WHERE email = ? AND seedProjectId IS NULL", email);
  }

  /// Granted testers whose seed never ran (granted before seeding shipped,
  /// or a seed that failed).
  unseeded(limit: number): BetaTester[] {
    return this.sql.exec(`SELECT ${TESTER_COLS} FROM beta_testers WHERE grantedUserId IS NOT NULL AND seededAt IS NULL ORDER BY grantedAt LIMIT ?`, limit)
      .toArray().map((r) => ({ ...r }) as unknown as BetaTester);
  }

  /// The hand ticks of the Beta page (ADR 0079): item id to ticked.
  ticks(userId: string): Record<string, boolean> {
    const out: Record<string, boolean> = {};
    for (const r of this.sql.exec<{ key: string; at: number }>("SELECT key, at FROM beta_progress WHERE userId = ?", userId).toArray()) out[r.key] = r.at > 0;
    return out;
  }

  /// A tick or an untick by hand. A row with `at = 0` keeps an untick, so a
  /// done seeded task does not tick the item again. False when the account
  /// is in neither beta.
  setTick(userId: string, item: string, ticked: boolean, now: number): boolean {
    if (!this.testerForUser(userId) && !this.openForUser(userId)) return false;
    this.sql.exec("INSERT INTO beta_progress (userId, key, at) VALUES (?, ?, ?) ON CONFLICT (userId, key) DO UPDATE SET at = excluded.at", userId, item, ticked ? now : 0);
    return true;
  }

  dismissCard(userId: string, now: number): boolean {
    const tester = this.sql.exec("UPDATE beta_testers SET cardDismissedAt = COALESCE(cardDismissedAt, ?) WHERE grantedUserId = ?", now, userId).rowsWritten > 0;
    const open = this.sql.exec("UPDATE beta_open SET cardDismissedAt = COALESCE(cardDismissedAt, ?) WHERE userId = ?", now, userId).rowsWritten > 0;
    return tester || open;
  }

  restoreCard(userId: string): boolean {
    if (!this.testerForUser(userId) && !this.openForUser(userId)) return false;
    this.sql.exec("UPDATE beta_testers SET cardDismissedAt = NULL WHERE grantedUserId = ?", userId);
    this.sql.exec("UPDATE beta_open SET cardDismissedAt = NULL WHERE userId = ?", userId);
    return true;
  }

  // ---- the open beta (ADR 0078): every new account, no code ----

  /// The open-beta row of an account, or null.
  openForUser(userId: string): BetaOpen | null {
    const r = this.sql.exec("SELECT userId, enrolledAt, seedProjectId, seedTaskIds, cardDismissedAt FROM beta_open WHERE userId = ?", userId).toArray()[0];
    return r ? { ...r } as unknown as BetaOpen : null;
  }

  /// Enrolls the account, once. Null when it is a code tester's or holds a
  /// row already (a project the person deleted does not come back).
  takeOpen(userId: string, now: number): BetaOpen | null {
    if (this.testerForUser(userId) || this.openForUser(userId)) return null;
    this.sql.exec("INSERT INTO beta_open (userId, enrolledAt) VALUES (?, ?)", userId, now);
    return this.openForUser(userId);
  }

  finishOpenSeed(userId: string, projectId: string, taskIds: Record<string, string>): void {
    this.sql.exec("UPDATE beta_open SET seedProjectId = ?, seedTaskIds = ? WHERE userId = ?", projectId, JSON.stringify(taskIds), userId);
  }

  /// The seed failed before it wrote anything: the account is not enrolled.
  dropOpen(userId: string): void {
    this.sql.exec("DELETE FROM beta_open WHERE userId = ? AND seedProjectId IS NULL", userId);
  }

  saveUsage(email: string, next: BetaUsage, now: number): BetaUsage {
    const merged = mergeUsage(parseUsage(this.tester(email)?.usage ?? null), next);
    this.sql.exec("UPDATE beta_testers SET usage = ?, usageAt = ? WHERE email = ?", JSON.stringify(merged), now, email);
    return merged;
  }

  /// Granted testers whose usage is oldest (the hourly refresh).
  staleUsage(before: number, limit: number): BetaTester[] {
    return this.sql.exec(
      `SELECT ${TESTER_COLS} FROM beta_testers WHERE grantedUserId IS NOT NULL AND COALESCE(usageAt, 0) < ? ORDER BY COALESCE(usageAt, 0) LIMIT ?`,
      before, limit,
    ).toArray().map((r) => ({ ...r }) as unknown as BetaTester);
  }

  /// Testers whose day-7 question is due: invited, joined before
  /// `joinedBefore`, not asked yet.
  questionsDue(joinedBefore: number, limit = 50): BetaTester[] {
    return this.sql.exec(
      `SELECT ${TESTER_COLS} FROM beta_testers WHERE ascState = 'invited' AND questionSentAt IS NULL AND mailOptOutAt IS NULL AND joinedAt < ? ORDER BY joinedAt LIMIT ?`,
      joinedBefore, limit,
    ).toArray().map((r) => ({ ...r }) as unknown as BetaTester);
  }

  /// Marks the question sent with its link's token hash. False when another
  /// sweep took it first.
  takeQuestion(email: string, tokenHash: string, now: number): boolean {
    return this.sql.exec(
      "UPDATE beta_testers SET questionSentAt = ?, answerTokenHash = ? WHERE email = ? AND questionSentAt IS NULL", now, tokenHash, email,
    ).rowsWritten > 0;
  }

  /// Records an answer; a later one replaces it. False for an unknown token.
  answer(tokenHash: string, answer: BetaAnswer, now: number): boolean {
    return this.sql.exec("UPDATE beta_testers SET answer = ?, answeredAt = ? WHERE answerTokenHash = ?", answer, now, tokenHash).rowsWritten > 0;
  }

  hasAnswerToken(tokenHash: string): boolean {
    return this.sql.exec("SELECT 1 FROM beta_testers WHERE answerTokenHash = ?", tokenHash).toArray().length > 0;
  }

  // ---- the day-14 questions (BETA_ONBOARDING_SPEC §8) ----

  /// Testers whose day-14 questions are due: invited, joined before
  /// `joinedBefore`, not asked yet.
  storiesDue(joinedBefore: number, limit = 50): BetaTester[] {
    return this.sql.exec(
      `SELECT ${TESTER_COLS} FROM beta_testers WHERE ascState = 'invited' AND storySentAt IS NULL AND mailOptOutAt IS NULL AND joinedAt < ? ORDER BY joinedAt LIMIT ?`,
      joinedBefore, limit,
    ).toArray().map((r) => ({ ...r }) as unknown as BetaTester);
  }

  /// Marks the questions sent with the link's token hash. False when another
  /// sweep took it first.
  takeStory(email: string, tokenHash: string, now: number): boolean {
    return this.sql.exec(
      "UPDATE beta_testers SET storySentAt = ?, storyTokenHash = ? WHERE email = ? AND storySentAt IS NULL", now, tokenHash, email,
    ).rowsWritten > 0;
  }

  testerForStoryToken(tokenHash: string): BetaTester | null {
    const r = this.sql.exec(`SELECT ${TESTER_COLS} FROM beta_testers WHERE storyTokenHash = ?`, tokenHash).toArray()[0];
    return r ? { ...r } as unknown as BetaTester : null;
  }

  story(email: string): BetaStory | null {
    const r = this.sql.exec(`SELECT ${STORY_COLS} FROM beta_stories WHERE email = ?`, email).toArray()[0];
    return r ? storyRow(r) : null;
  }

  /// The tester's answers; a later send replaces them. New words go back to
  /// pending, so nothing mz has not read reaches the site, and mz's edit of
  /// the old quote goes. Withdrawn consent alone keeps the rest.
  saveStory(email: string, input: BetaStoryInput, activeDays: number | null, now: number): BetaStory {
    const had = this.story(email);
    const sameWords = had !== null && had.quote === input.quote;
    const status: BetaStoryStatus = sameWords ? had.status : "pending";
    this.sql.exec(
      `INSERT INTO beta_stories (id, email, usedFor, changed, almostStopped, quote, consent, name, nameStyle, role, shown, status, featured, activeDays, submittedAt, updatedAt, approvedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'pending', 0, ?, ?, ?, NULL)
       ON CONFLICT(email) DO UPDATE SET usedFor = excluded.usedFor, changed = excluded.changed, almostStopped = excluded.almostStopped,
         quote = excluded.quote, consent = excluded.consent, name = excluded.name, nameStyle = excluded.nameStyle, role = excluded.role,
         shown = ?, status = ?, featured = ?, approvedAt = ?, updatedAt = excluded.updatedAt`,
      `bs_${randomId(12).replace(/[^A-Za-z0-9]/g, "x")}`, email, input.usedFor, input.changed, input.almostStopped, input.quote, input.consent ? 1 : 0, input.name, input.nameStyle, input.role,
      activeDays, now, now,
      sameWords ? had.shown : null, status, sameWords && had.featured ? 1 : 0, sameWords ? had.approvedAt : null,
    );
    return this.story(email)!;
  }

  /// Every story, newest first (the admin card).
  stories(): BetaStory[] {
    return this.sql.exec(`SELECT ${STORY_COLS} FROM beta_stories ORDER BY submittedAt DESC`).toArray().map(storyRow);
  }

  /// mz's decision on one story: the edited quote, the state, featured.
  moderateStory(id: string, change: { shown?: string | null; status?: BetaStoryStatus; featured?: boolean }, now: number): BetaStory | null {
    const r = this.sql.exec(`SELECT ${STORY_COLS} FROM beta_stories WHERE id = ?`, id).toArray()[0];
    if (!r) return null;
    const had = storyRow(r);
    const email = had.email;
    const status = change.status ?? had.status;
    this.sql.exec(
      "UPDATE beta_stories SET shown = ?, status = ?, featured = ?, approvedAt = ? WHERE email = ?",
      change.shown !== undefined ? change.shown : had.shown, status,
      (change.featured ?? had.featured) ? 1 : 0,
      status === "approved" ? (had.approvedAt ?? now) : null, email,
    );
    return this.story(email);
  }

  /// The quotes the site shows: approved by mz, allowed by the tester, with
  /// words. `id` is opaque so no address reaches the page.
  publicQuotes(): PublicQuote[] {
    return this.stories()
      .filter((s) => s.status === "approved" && s.consent && (s.shown ?? s.quote ?? "").trim())
      .sort((a, b) => Number(b.featured) - Number(a.featured) || (b.approvedAt ?? 0) - (a.approvedAt ?? 0))
      .map((s) => ({
        id: s.id, quote: (s.shown ?? s.quote)!.trim(), name: shownName(s.name, s.nameStyle),
        role: s.nameStyle === "anonymous" ? null : s.role, featured: s.featured, since: s.approvedAt ?? s.updatedAt,
      }));
  }

  /// Account deletion: the grant, the seed and what the account did go
  /// with the account; the tester and their day-7 answer stay.
  forgetUser(userId: string): void {
    this.sql.exec(`UPDATE beta_testers SET grantedUserId = NULL, grantedAt = NULL, seededAt = NULL, seedProjectId = NULL,
      seedTaskIds = NULL, cardDismissedAt = NULL, usage = NULL, usageAt = NULL WHERE grantedUserId = ?`, userId);
    this.sql.exec("DELETE FROM beta_open WHERE userId = ?", userId);
    this.sql.exec("DELETE FROM beta_progress WHERE userId = ?", userId);
  }
}
