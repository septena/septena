// Support conversations (ADR 0054, docs/SUPPORT_SPEC.md §5). One object for
// every sender: support volume is small, and one writer makes `message_id`
// idempotency and the retry sweep simple. A conversation is the rows of one
// `reporter_ref` (`user:<id>` or `install:<sha256 of the support key>`).

import { DurableObject } from "cloudflare:workers";
import type { Env } from "../env.js";
import { discardRestoreTest, restoreBackup, writeBackup, type BackupResult, type RestoreResult } from "../backups/snapshot.js";
import type { SupportSource } from "./starlings.js";

export const SUPPORT_STORE_NAME = "support";
/** Rows older than this are deleted by the cron (spec §5, Retention). */
export const SUPPORT_RETENTION_MS = 365 * 86_400_000;

export type SupportDirection = "in" | "out";
export type SupportState = "pending" | "sent";
/** Where an inbound item is in the one queue (spec §11.5). */
export const QUEUE_STATUSES = ["new", "working", "done", "closed"] as const;
export type QueueStatus = (typeof QUEUE_STATUSES)[number];

export interface SupportMessage {
  id: string;
  direction: SupportDirection;
  text: string;
  authorName: string | null;
  createdAt: number;
  readAt: number | null;
  state: SupportState;
}

/** What a pending row needs to be sent to Starlings again. */
export interface PendingMessage {
  id: string;
  reporterRef: string;
  text: string;
  email: string | null;
  name: string | null;
  diagnostics: string | null;
  source: SupportSource;
  /** The R2 key of the screenshot, or null. */
  screenshot: string | null;
  /** The id of the last failed request the app saw, or null. */
  requestId?: string | null;
}

export interface InboundInput {
  id: string;
  reporterRef: string;
  text: string;
  email: string | null;
  name: string | null;
  diagnostics: string | null;
  source?: SupportSource;
  screenshot?: string | null;
  requestId?: string | null;
  now: number;
}

/** One inbound item as the admin queue shows it. */
export interface QueueItem {
  id: string;
  reporterRef: string;
  text: string;
  email: string | null;
  name: string | null;
  diagnostics: string | null;
  source: SupportSource;
  screenshot: string | null;
  status: QueueStatus;
  state: SupportState;
  createdAt: number;
  replies: number;
  requestId: string | null;
  /** The linked tracker issue, `owner/repo#N`, or null (feedback standard §7). */
  issue: string | null;
  /** The fix notice drafted when the issue closed as completed. A person sends it. */
  fixDraft: string | null;
}

type Row = {
  id: string;
  reporter_ref: string;
  direction: SupportDirection;
  text: string;
  email: string | null;
  name: string | null;
  diagnostics: string | null;
  author_name: string | null;
  state: SupportState;
  created_at: number;
  read_at: number | null;
  source: SupportSource | null;
  screenshot: string | null;
  status: QueueStatus | null;
  request_id: string | null;
  issue: string | null;
  fix_draft: string | null;
};

function toMessage(row: Row): SupportMessage {
  return {
    id: row.id,
    direction: row.direction,
    text: row.text,
    authorName: row.author_name,
    createdAt: row.created_at,
    readAt: row.read_at,
    state: row.state,
  };
}

export function supportStoreFor(env: Env): DurableObjectStub<SupportStore> | null {
  if (!env.SUPPORT_STORE) return null;
  return env.SUPPORT_STORE.get(env.SUPPORT_STORE.idFromName(SUPPORT_STORE_NAME));
}

export class SupportStore extends DurableObject<Env> {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => this.migrate());
  }

  private migrate(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS support_messages (
        id           TEXT PRIMARY KEY,
        reporter_ref TEXT NOT NULL,
        direction    TEXT NOT NULL,
        text         TEXT NOT NULL,
        email        TEXT,
        name         TEXT,
        diagnostics  TEXT,
        author_name  TEXT,
        state        TEXT NOT NULL,
        created_at   INTEGER NOT NULL,
        read_at      INTEGER
      );
      CREATE INDEX IF NOT EXISTS support_messages_ref ON support_messages (reporter_ref, created_at);
      CREATE INDEX IF NOT EXISTS support_messages_state ON support_messages (state, created_at);
      CREATE TABLE IF NOT EXISTS support_aliases (
        from_ref TEXT PRIMARY KEY,
        to_ref   TEXT NOT NULL
      );
    `);
    // Spec §11: the source, the screenshot and the queue status of each row.
    const cols = new Set(this.sql.exec<{ name: string }>("PRAGMA table_info(support_messages)").toArray().map((r) => r.name));
    for (const [name, type] of [["source", "TEXT"], ["screenshot", "TEXT"], ["status", "TEXT"], ["request_id", "TEXT"], ["issue", "TEXT"], ["fix_draft", "TEXT"]] as const) {
      if (!cols.has(name)) this.sql.exec(`ALTER TABLE support_messages ADD COLUMN ${name} ${type}`);
    }
    this.sql.exec("CREATE INDEX IF NOT EXISTS support_messages_queue ON support_messages (direction, created_at)");
  }

  private row(id: string): Row | null {
    return this.sql.exec<Row>("SELECT * FROM support_messages WHERE id = ?", id).toArray()[0] ?? null;
  }

  /** Stores a sender's message. A repeated id returns the stored row and adds nothing. */
  addInbound(input: InboundInput): { message: SupportMessage; created: boolean } | { conflict: true } {
    const existing = this.row(input.id);
    // Another sender's id is a conflict, never a read of their message.
    if (existing) return existing.reporter_ref === input.reporterRef ? { message: toMessage(existing), created: false } : { conflict: true };
    this.sql.exec(
      `INSERT INTO support_messages (id, reporter_ref, direction, text, email, name, diagnostics, author_name, state, created_at, read_at, source, screenshot, status, request_id)
       VALUES (?, ?, 'in', ?, ?, ?, ?, NULL, 'pending', ?, ?, ?, ?, 'new', ?)`,
      input.id, input.reporterRef, input.text, input.email, input.name, input.diagnostics, input.now, input.now,
      input.source ?? "app", input.screenshot ?? null, input.requestId ?? null,
    );
    return { message: toMessage(this.row(input.id)!), created: true };
  }

  /** Counts the sender's messages since `since`, for the rate limit. */
  countInboundSince(reporterRef: string, since: number): number {
    const row = this.sql.exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM support_messages WHERE reporter_ref = ? AND direction = 'in' AND created_at >= ?",
      reporterRef, since,
    ).toArray()[0];
    return Number(row?.n ?? 0);
  }

  markSent(id: string): void {
    this.sql.exec("UPDATE support_messages SET state = 'sent' WHERE id = ? AND state = 'pending'", id);
  }

  /** The conversation, oldest first, and how many replies are unread. */
  conversation(reporterRef: string): { messages: SupportMessage[]; unread: number } {
    const rows = this.sql.exec<Row>(
      "SELECT * FROM support_messages WHERE reporter_ref = ? ORDER BY created_at ASC, id ASC",
      reporterRef,
    ).toArray();
    const messages = rows.map(toMessage);
    return { messages, unread: messages.filter((m) => m.direction === "out" && m.readAt === null).length };
  }

  markRead(reporterRef: string, now: number): void {
    this.sql.exec(
      "UPDATE support_messages SET read_at = ? WHERE reporter_ref = ? AND direction = 'out' AND read_at IS NULL",
      now, reporterRef,
    );
  }

  /**
   * Stores a member's reply. A repeated id adds nothing. Returns the address
   * to notify (the sender's latest email), or null when there is none or the
   * reply was a repeat.
   */
  addReply(input: { id: string; reporterRef: string; text: string; authorName: string; now: number }): { created: boolean; email: string | null; ref: string } {
    if (this.row(input.id)) return { created: false, email: null, ref: this.resolve(input.reporterRef) };
    // Starlings keys its thread by the ref it was first sent: a reply to a
    // conversation that moved to an account lands on the account.
    const ref = this.resolve(input.reporterRef);
    this.sql.exec(
      `INSERT INTO support_messages (id, reporter_ref, direction, text, email, name, diagnostics, author_name, state, created_at, read_at)
       VALUES (?, ?, 'out', ?, NULL, NULL, NULL, ?, 'sent', ?, NULL)`,
      input.id, ref, input.text, input.authorName, input.now,
    );
    const latest = this.sql.exec<{ email: string | null }>(
      "SELECT email FROM support_messages WHERE reporter_ref = ? AND direction = 'in' AND email IS NOT NULL ORDER BY created_at DESC LIMIT 1",
      ref,
    ).toArray()[0];
    return { created: true, email: latest?.email ?? null, ref };
  }

  /** Messages Starlings has not taken yet, oldest first. */
  pending(limit: number): PendingMessage[] {
    return this.sql.exec<Row>(
      "SELECT * FROM support_messages WHERE direction = 'in' AND state = 'pending' ORDER BY created_at ASC LIMIT ?",
      limit,
    ).toArray().map((row) => ({
      id: row.id, reporterRef: row.reporter_ref, text: row.text, email: row.email, name: row.name, diagnostics: row.diagnostics,
      source: row.source ?? "app", screenshot: row.screenshot, requestId: row.request_id,
    }));
  }

  /** True when an inbound row with this id exists (any sender). */
  has(id: string): boolean {
    return this.row(id) !== null;
  }

  /** The first inbound message of a sender, or null (the beta checklist). */
  firstInboundAt(reporterRef: string): number | null {
    const row = this.sql.exec<{ v: number | null }>(
      "SELECT MIN(created_at) AS v FROM support_messages WHERE reporter_ref = ? AND direction = 'in'", reporterRef,
    ).toArray()[0];
    return row?.v ?? null;
  }

  /** The one queue (spec §11.5): inbound items, newest first. */
  queue(input: { status?: QueueStatus; limit: number }): QueueItem[] {
    const where = input.status ? "AND COALESCE(m.status, 'new') = ?" : "";
    const args: SqlStorageValue[] = input.status ? [input.status, input.limit] : [input.limit];
    return this.sql.exec<Row & { replies: number }>(
      `SELECT m.*, (SELECT COUNT(*) FROM support_messages r WHERE r.reporter_ref = m.reporter_ref AND r.direction = 'out' AND r.created_at > m.created_at) AS replies
         FROM support_messages m WHERE m.direction = 'in' ${where} ORDER BY m.created_at DESC LIMIT ?`,
      ...args,
    ).toArray().map((row) => ({
      id: row.id, reporterRef: row.reporter_ref, text: row.text, email: row.email, name: row.name, diagnostics: row.diagnostics,
      source: row.source ?? "app", screenshot: row.screenshot, status: row.status ?? "new", state: row.state,
      createdAt: row.created_at, replies: Number(row.replies ?? 0),
      requestId: row.request_id, issue: row.issue, fixDraft: row.fix_draft,
    }));
  }

  /** Links an inbound item to a tracker issue, or clears the link. A changed link drops the old draft. False when there is no such item. */
  setIssue(id: string, issue: string | null): boolean {
    return this.sql.exec("UPDATE support_messages SET fix_draft = CASE WHEN COALESCE(issue, '') = COALESCE(?, '') THEN fix_draft ELSE NULL END, issue = ? WHERE id = ? AND direction = 'in'", issue, issue, id).rowsWritten > 0;
  }

  /** Linked items that wait for a fix notice: an issue, no draft, not yet done or closed. */
  awaitingFix(limit: number): { id: string; issue: string }[] {
    return this.sql.exec<{ id: string; issue: string }>(
      `SELECT id, issue FROM support_messages WHERE direction = 'in' AND issue IS NOT NULL AND fix_draft IS NULL
         AND COALESCE(status, 'new') IN ('new', 'working') ORDER BY created_at ASC LIMIT ?`,
      limit,
    ).toArray();
  }

  setFixDraft(id: string, draft: string): void {
    this.sql.exec("UPDATE support_messages SET fix_draft = ? WHERE id = ? AND direction = 'in' AND fix_draft IS NULL", draft, id);
  }

  /** Counts of the queue by status. */
  queueCounts(): Record<QueueStatus, number> {
    const out: Record<QueueStatus, number> = { new: 0, working: 0, done: 0, closed: 0 };
    for (const r of this.sql.exec<{ s: QueueStatus; n: number }>(
      "SELECT COALESCE(status, 'new') AS s, COUNT(*) AS n FROM support_messages WHERE direction = 'in' GROUP BY 1",
    ).toArray()) if (r.s in out) out[r.s] = Number(r.n);
    return out;
  }

  /** Sets an inbound item's queue status. False when there is no such item. */
  setStatus(id: string, status: QueueStatus): boolean {
    return this.sql.exec("UPDATE support_messages SET status = ? WHERE id = ? AND direction = 'in'", status, id).rowsWritten > 0;
  }

  /** The R2 key of an item's screenshot, or null. */
  screenshotKey(id: string): string | null {
    return this.row(id)?.screenshot ?? null;
  }

  /** A signed-out conversation joins the account at sign-in (spec §5). */
  moveConversation(from: string, to: string): number {
    if (from === to) return 0;
    const moved = this.sql.exec("UPDATE support_messages SET reporter_ref = ? WHERE reporter_ref = ?", to, from).rowsWritten;
    if (moved > 0) {
      this.sql.exec("INSERT OR REPLACE INTO support_aliases (from_ref, to_ref) VALUES (?, ?)", from, to);
    }
    return moved;
  }

  private resolve(ref: string): string {
    return this.sql.exec<{ to_ref: string }>("SELECT to_ref FROM support_aliases WHERE from_ref = ?", ref).toArray()[0]?.to_ref ?? ref;
  }

  /** Deletes rows past retention. Returns the count and the screenshot keys to delete from R2. */
  purgeBefore(cutoff: number): { purged: number; screenshots: string[] } {
    const screenshots = this.sql.exec<{ k: string }>(
      "SELECT screenshot AS k FROM support_messages WHERE created_at < ? AND screenshot IS NOT NULL", cutoff,
    ).toArray().map((r) => r.k);
    const purged = this.sql.exec("DELETE FROM support_messages WHERE created_at < ?", cutoff).rowsWritten;
    return { purged, screenshots };
  }

  // ---- backup and restore (#1197, docs/backups.md, src/backups/) ----

  /// Writes this object's tables as JSON to `key` in the backup bucket.
  async backupTo(key: string): Promise<BackupResult> {
    return writeBackup(this.ctx.storage, this.env.BACKUPS, key, this.env.BACKUP_PUBLIC_KEY);
  }

  /// Replaces this object's tables with a backup. `throwaway` marks it as a
  /// restore test target first; only such an object can be discarded.
  /// `secretKey` decrypts the file for this call only; it is never stored.
  async restoreFrom(key: string, throwaway: boolean, secretKey?: string): Promise<RestoreResult> {
    return restoreBackup(this.ctx.storage, this.env.BACKUPS, key, throwaway, secretKey);
  }

  /// Wipes a restore test target. Refuses any other object.
  async discardRestoreTest(): Promise<boolean> {
    return discardRestoreTest(this.ctx.storage);
  }
}
