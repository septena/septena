// "Fill in" rules (docs/MOVING_IN_SPEC.md I5, mirrors SeptenaCore/Import/ImportFill.swift).

/** One "Fill in" run on a batch: how many tasks got each field. */
export interface ImportFillRecord {
  date: string;
  checklists: number;
  tags: number;
  stars: number;
}

export function isImportFillRecordEmpty(record: ImportFillRecord): boolean {
  return record.checklists === 0 && record.tags === 0 && record.stars === 0;
}

/**
 * The fields a task carries since I5 (checklist, tags, star). The planner
 * reports exactly these as `mapped`.
 */
export const IMPORT_FILL_MAPPED_FIELDS: ReadonlySet<string> = new Set([
  "checklist",
  "tags",
  "starred",
]);

/** What the bundle holds for one task. */
export interface ImportFillSource {
  checklistCount: number;
  tagCount: number;
  starred: boolean;
}

/** What the task holds now. Null means the task is gone or in Recently Deleted. */
export interface ImportFillCurrent {
  hasChecklist: boolean;
  hasTags: boolean;
  starred: boolean;
}

export interface ImportFillDecision {
  checklist: boolean;
  tags: boolean;
  star: boolean;
}

export function hasAnyImportFill(decision: ImportFillDecision): boolean {
  return decision.checklist || decision.tags || decision.star;
}

/**
 * A field is set only when the bundle has a value, the batch did not already
 * write it (`alreadyWritten`), and the task has nothing there now.
 */
export function decideImportFill(
  source: ImportFillSource,
  current: ImportFillCurrent | null,
  alreadyWritten: ReadonlySet<string>,
): ImportFillDecision {
  if (!current) {
    return { checklist: false, tags: false, star: false };
  }
  return {
    checklist: source.checklistCount > 0 && !current.hasChecklist && !alreadyWritten.has("checklist"),
    tags: source.tagCount > 0 && !current.hasTags && !alreadyWritten.has("tags"),
    star: source.starred && !current.starred && !alreadyWritten.has("starred"),
  };
}
