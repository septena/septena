// Internal API of the import engine (ADR 0021, docs/MOVING_IN_SPEC.md §2).
// Wire shape matches `registry/conformance/import-bundle.schema.json` and
// `SeptenaCore/Import/ImportBundle.swift`.

export const IMPORT_BUNDLE_FORMAT = "septena.import";
export const IMPORT_BUNDLE_VERSION = 1;

export type ImportJSON =
  | string
  | number
  | boolean
  | null
  | ImportJSON[]
  | { [key: string]: ImportJSON };

export type ImportOriginal = Record<string, ImportJSON>;

export type ImportEntity = "area" | "project" | "heading" | "task";

export const IMPORT_ENTITIES: readonly ImportEntity[] = ["area", "project", "heading", "task"];

export type ImportInputKind = "file" | "localLibrary" | "account";

export type ImportFieldDisposition = "mapped" | "transformed" | "preserved" | "unsupported";

export interface ImportCoverage {
  field: string;
  disposition: ImportFieldDisposition;
  note?: string | null;
}

export interface ImportBundleSource {
  app: string;
  adapter: string;
  account?: string | null;
  exportedAt: string;
}

export interface ImportArea {
  sourceId: string;
  title: string;
  notes?: string | null;
  emoji?: string | null;
  position?: number | null;
  original?: ImportOriginal | null;
}

export type ImportProjectStatus = "active" | "done" | "cancelled";

export interface ImportProject {
  sourceId: string;
  title: string;
  area?: string | null;
  notes?: string | null;
  status: ImportProjectStatus;
  completedAt?: string | null;
  position?: number | null;
  original?: ImportOriginal | null;
}

export interface ImportHeading {
  sourceId: string;
  title: string;
  project: string;
  position?: number | null;
  original?: ImportOriginal | null;
}

export type ImportTaskStatus = "open" | "done" | "cancelled";

export interface ImportChecklistItem {
  title: string;
  done: boolean;
}

export type ImportTaskRefRole = "about" | "from" | "blocked_by" | "follow_up";

export interface ImportTaskRefSnapshot {
  title?: string | null;
  subtitle?: string | null;
  date?: string | null;
  url?: string | null;
  rawId?: string | null;
  account?: string | null;
}

export interface ImportTaskRef {
  key: string;
  role?: ImportTaskRefRole | null;
  snapshot?: ImportTaskRefSnapshot | null;
}

export type ImportReminderMode = "floating" | "fixed";

export interface ImportReminder {
  fireAt: string;
  mode: ImportReminderMode;
}

export type ImportRecurrenceUnit = "day" | "week" | "month" | "year";

export interface ImportRecurrenceOrdinalWeekday {
  ordinal: -1 | 1 | 2 | 3 | 4;
  weekday: number;
}

export interface ImportRecurrence {
  unit: ImportRecurrenceUnit;
  interval: number;
  afterCompletion: boolean;
  weekdays?: number[] | null;
  monthDay?: number | null;
  ordinalWeekday?: ImportRecurrenceOrdinalWeekday | null;
}

export interface ImportTask {
  sourceId: string;
  title: string;
  notes?: string | null;
  area?: string | null;
  project?: string | null;
  heading?: string | null;
  status: ImportTaskStatus;
  trashed: boolean;
  today: boolean;
  scheduled?: string | null;
  deadline?: string | null;
  completedAt?: string | null;
  createdAt?: string | null;
  position?: number | null;
  reminder?: ImportReminder | null;
  recurrence?: ImportRecurrence | null;
  checklist?: ImportChecklistItem[] | null;
  tags?: string[] | null;
  starred?: boolean | null;
  sourceURL?: string | null;
  refs?: ImportTaskRef[] | null;
  original?: ImportOriginal | null;
}

export interface ImportUnsupported {
  entity: string;
  field: string;
  count: number;
  note?: string | null;
}

export interface ImportBundle {
  format: string;
  version: number;
  source: ImportBundleSource;
  areas: ImportArea[];
  projects: ImportProject[];
  headings: ImportHeading[];
  tasks: ImportTask[];
  unsupported: ImportUnsupported[];
}

export type ImportErrorCode =
  | "notABundle"
  | "unknownVersion"
  | "duplicateSourceIDs"
  | "emptySource"
  | "batchNotFound"
  | "legacyBatchNotUndoable";

export class ImportError extends Error {
  readonly code: ImportErrorCode;
  readonly version?: number;
  readonly entity?: ImportEntity;

  constructor(code: ImportErrorCode, details?: { version?: number; entity?: ImportEntity }) {
    super(ImportError.defaultMessage(code, details));
    this.name = "ImportError";
    this.code = code;
    this.version = details?.version;
    this.entity = details?.entity;
  }

  private static defaultMessage(
    code: ImportErrorCode,
    details?: { version?: number; entity?: ImportEntity },
  ): string {
    switch (code) {
      case "notABundle":
        return "This file is not a Septena import.";
      case "unknownVersion":
        return `This import was made by a newer version of Septena (format ${details?.version ?? "?"}). Update the app and try again.`;
      case "duplicateSourceIDs":
        return `The import contains the same ${details?.entity ?? "item"} twice.`;
      case "emptySource":
        return "There is nothing to import.";
      case "batchNotFound":
        return "That import could not be found on this device.";
      case "legacyBatchNotUndoable":
        return "This import ran before Septena kept a record of imports, so it cannot be undone.";
    }
  }
}

export function isImportBundleEmpty(bundle: ImportBundle): boolean {
  return bundle.areas.length === 0 && bundle.projects.length === 0 && bundle.tasks.length === 0;
}

/**
 * Refuses a bundle this engine cannot read, and one whose source ids collide
 * (the engine keys lineage on them).
 */
export function validateImportBundle(bundle: ImportBundle): void {
  if (bundle.format !== IMPORT_BUNDLE_FORMAT) {
    throw new ImportError("notABundle");
  }
  if (bundle.version !== IMPORT_BUNDLE_VERSION) {
    throw new ImportError("unknownVersion", { version: bundle.version });
  }
  const checks: Array<[ImportEntity, string[]]> = [
    ["area", bundle.areas.map((a) => a.sourceId)],
    ["project", bundle.projects.map((p) => p.sourceId)],
    ["heading", bundle.headings.map((h) => h.sourceId)],
    ["task", bundle.tasks.map((t) => t.sourceId)],
  ];
  for (const [entity, ids] of checks) {
    if (new Set(ids).size !== ids.length) {
      throw new ImportError("duplicateSourceIDs", { entity });
    }
  }
}
