// Device-local import ledger (docs/MOVING_IN_SPEC.md §4.4,
// mirrors SeptenaCore/Import/ImportLedger.swift).
// Holds the lineage later plans skip on, the bundle originals, and the
// fingerprints Undo uses to tell an untouched row from an edited one.

import type { ImportBundle, ImportBundleSource, ImportEntity } from "./bundle.ts";
import type { ImportFillRecord } from "./fill.ts";
import {
  lineageKeyString,
  type ImportItemAction,
  type ImportOptions,
  type ImportReport,
} from "./planner.ts";

export type ImportBatchState = "applying" | "applied" | "partial" | "undone";

export interface ImportLedgerItem {
  entity: ImportEntity;
  sourceId: string;
  septenaID: string;
  action: ImportItemAction;
  /** The row's fields as the import wrote them. Undo deletes a created row only while it still matches. */
  fingerprint: string | null;
}

export interface ImportLedgerBatch {
  id: string;
  source: ImportBundleSource;
  options: ImportOptions;
  state: ImportBatchState;
  startedAt: string;
  finishedAt?: string | null;
  report: ImportReport;
  items: ImportLedgerItem[];
  /** The bundle as read, so every preserved field and original stays recoverable. */
  bundle: ImportBundle;
  /** Set by undo: created rows kept because the user changed them or they hold user rows. */
  keptOnUndo?: string[] | null;
  lastError?: string | null;
  /** Pre-engine lineage-only batch; undo refuses it. */
  legacy?: boolean | null;
  /** "Fill in" runs, oldest first (I5). */
  fills?: ImportFillRecord[] | null;
}

export interface ImportLedgerStore {
  save(batch: ImportLedgerBatch): Promise<void>;
  load(batchId: string): Promise<ImportLedgerBatch | null>;
  all(): Promise<ImportLedgerBatch[]>;
}

/**
 * Source item -> Septena id, from every batch that wrote rows (`applied`,
 * `partial`, and `applying`; `undone` batches no longer own their rows).
 * Iterates oldest-first so newer batches win on the same lineage key.
 */
export function buildLineage(batches: readonly ImportLedgerBatch[]): Map<string, string> {
  const sortedOldestFirst = [...batches].sort((a, b) =>
    a.startedAt < b.startedAt ? -1 : a.startedAt > b.startedAt ? 1 : 0,
  );
  const out = new Map<string, string>();
  for (const batch of sortedOldestFirst) {
    if (batch.state === "undone") continue;
    for (const item of batch.items) {
      const key = lineageKeyString({
        app: batch.source.app,
        account: batch.source.account ?? null,
        entity: item.entity,
        sourceId: item.sourceId,
      });
      out.set(key, item.septenaID);
    }
  }
  return out;
}

export async function loadLineage(store: ImportLedgerStore): Promise<Map<string, string>> {
  return buildLineage(await store.all());
}

/** In-memory ledger store for tests and non-IndexedDB environments. */
export class MemoryImportLedger implements ImportLedgerStore {
  private readonly batches = new Map<string, ImportLedgerBatch>();

  async save(batch: ImportLedgerBatch): Promise<void> {
    this.batches.set(batch.id, structuredClone(batch));
  }

  async load(batchId: string): Promise<ImportLedgerBatch | null> {
    const found = this.batches.get(batchId);
    return found ? structuredClone(found) : null;
  }

  async all(): Promise<ImportLedgerBatch[]> {
    return Array.from(this.batches.values())
      .map((b) => structuredClone(b))
      .sort((a, b) => (a.startedAt > b.startedAt ? -1 : a.startedAt < b.startedAt ? 1 : 0));
  }
}

export interface LocalStoreBatchBackend {
  saveImportBatch(batch: ImportLedgerBatch): Promise<void>;
  loadImportBatch(id: string): Promise<ImportLedgerBatch | null>;
  loadAllImportBatches(): Promise<ImportLedgerBatch[]>;
}

/** IndexedDB-backed ledger store using LocalStore (wiped automatically on sign-out / account switch). */
export class LocalStoreImportLedger implements ImportLedgerStore {
  private readonly backend: LocalStoreBatchBackend;

  constructor(backend: LocalStoreBatchBackend) {
    this.backend = backend;
  }

  async save(batch: ImportLedgerBatch): Promise<void> {
    await this.backend.saveImportBatch(batch);
  }

  async load(batchId: string): Promise<ImportLedgerBatch | null> {
    return this.backend.loadImportBatch(batchId);
  }

  async all(): Promise<ImportLedgerBatch[]> {
    const rows = await this.backend.loadAllImportBatches();
    return rows.sort((a, b) => (a.startedAt > b.startedAt ? -1 : a.startedAt < b.startedAt ? 1 : 0));
  }
}
