// Pure dry-run planner (docs/MOVING_IN_SPEC.md §4.1, mirrors SeptenaCore/Import/ImportPlanner.swift).
// Bundle + snapshot of existing data + options -> plan + report.

import { parseRef } from "../core/index.ts";
import {
  ImportError,
  isImportBundleEmpty,
  validateImportBundle,
  type ImportBundle,
  type ImportBundleSource,
  type ImportChecklistItem,
  type ImportEntity,
  type ImportFieldDisposition,
  type ImportProjectStatus,
  type ImportRecurrence,
  type ImportReminder,
  type ImportTaskRef,
  type ImportTaskStatus,
  type ImportUnsupported,
} from "./bundle.ts";
import { IMPORT_FILL_MAPPED_FIELDS } from "./fill.ts";

export interface ImportOptions {
  includeCompleted: boolean;
  includeCancelled: boolean;
  includeTrashed: boolean;
  /** A source area/project whose title matches a live Septena one maps onto it. */
  mergeMatchingTitles: boolean;
  /** Retired since I5 (#76); kept so older ledgers decode. */
  checklistIntoNotes: boolean;
  /** Retired since I5 (#96); kept so older ledgers decode. */
  tagsIntoNotes: boolean;
  /** Re-create items imported before and deleted since. */
  reimportDeleted: boolean;
}

export const DEFAULT_IMPORT_OPTIONS: ImportOptions = {
  includeCompleted: false,
  includeCancelled: false,
  includeTrashed: false,
  mergeMatchingTitles: true,
  checklistIntoNotes: false,
  tagsIntoNotes: false,
  reimportDeleted: false,
};

/** Identifies one source item across batches. */
export interface ImportLineageKey {
  app: string;
  account: string | null;
  entity: ImportEntity;
  sourceId: string;
}

export function lineageKeyString(key: ImportLineageKey): string {
  return JSON.stringify([key.app, key.account ?? null, key.entity, key.sourceId]);
}

export interface ImportExistingArea {
  id: string;
  title: string;
}

export interface ImportExistingProject {
  id: string;
  title: string;
  area: string | null;
}

/** What the user already has, read once by the caller before planning. */
export interface ImportExisting {
  areas: ImportExistingArea[];
  projects: ImportExistingProject[];
  liveTaskIDs: Set<string>;
  liveAreaIDs: Set<string>;
  liveProjectIDs: Set<string>;
  /** Prior imports: `lineageKeyString(key)` -> the Septena id that item became. */
  lineage: Map<string, string>;
}

export function emptyImportExisting(): ImportExisting {
  return {
    areas: [],
    projects: [],
    liveTaskIDs: new Set(),
    liveAreaIDs: new Set(),
    liveProjectIDs: new Set(),
    lineage: new Map(),
  };
}

export type ImportItemAction = "create" | "merge";

export interface ImportPlannedArea {
  sourceId: string;
  title: string;
  notes: string | null;
  emoji: string | null;
  septenaID: string;
  action: ImportItemAction;
}

export interface ImportPlannedProject {
  sourceId: string;
  title: string;
  notes: string | null;
  status: ImportProjectStatus;
  areaSeptenaID: string | null;
  septenaID: string;
  action: ImportItemAction;
}

export interface ImportPlannedHeading {
  sourceId: string;
  title: string;
  projectSeptenaID: string;
  position: number;
}

export interface ImportPlannedTask {
  sourceId: string;
  title: string;
  notes: string | null;
  areaSeptenaID: string | null;
  projectSeptenaID: string | null;
  /** Resolved at apply time: headings created in this batch get ids at apply time. */
  headingSourceId: string | null;
  /** A heading from an earlier batch, already in the store. */
  existingHeadingID: string | null;
  status: ImportTaskStatus;
  trashed: boolean;
  today: boolean;
  /** Calendar day YYYY-MM-DD, or null. */
  scheduled: string | null;
  /** Calendar day YYYY-MM-DD, or null. */
  deadline: string | null;
  position: number;
  reminder: ImportReminder | null;
  recurrence: ImportRecurrence | null;
  refs: ImportTaskRef[];
  checklist: ImportChecklistItem[];
  tags: string[];
  starred: boolean;
}

export interface ImportEntityCounts {
  inSource: number;
  create: number;
  merge: number;
  /** Imported in an earlier batch and still there. */
  alreadyImported: number;
  /** Left out by the options (completed, cancelled, trashed, deleted since). */
  filtered: number;
}

export interface ImportFieldReport {
  field: string;
  disposition: ImportFieldDisposition;
  count: number;
  note: string | null;
}

export interface ImportReport {
  counts: Record<ImportEntity, ImportEntityCounts>;
  fields: ImportFieldReport[];
  /** Tasks whose project or heading is not in the bundle; they land in their area or the Inbox. */
  danglingReferences: number;
  /** Losses the adapter declared (bundle `unsupported`). */
  adapterUnsupported: ImportUnsupported[];
}

export interface ImportPlan {
  batchID: string;
  source: ImportBundleSource;
  options: ImportOptions;
  areas: ImportPlannedArea[];
  projects: ImportPlannedProject[];
  headings: ImportPlannedHeading[];
  tasks: ImportPlannedTask[];
  report: ImportReport;
  /** The bundle the plan came from, for the ledger's originals. */
  bundle: ImportBundle;
}

export interface PlanImportConfig {
  batchID?: string;
  idGenerator?: () => string;
  canParseRef?: (input: string) => boolean;
}

const SHORTCODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

function generateShortcode(length = 6): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += SHORTCODE_ALPHABET[b % SHORTCODE_ALPHABET.length];
  return out;
}

function defaultCanParseRef(input: string): boolean {
  try {
    parseRef(input);
    return true;
  } catch {
    return false;
  }
}

function normalizedTitle(title: string): string {
  return title.trim().split(/\s+/).filter(Boolean).join(" ").toLowerCase();
}

function orderedByPosition<T extends { position?: number | null }>(items: readonly T[]): T[] {
  return items
    .map((element, offset) => ({ element, offset }))
    .sort((a, b) => {
      const pa = a.element.position ?? Number.MAX_VALUE;
      const pb = b.element.position ?? Number.MAX_VALUE;
      return pa === pb ? a.offset - b.offset : pa - pb;
    })
    .map((entry) => entry.element);
}

/** Validates a YYYY-MM-DD calendar day string (matches Swift DateFormatter yyyy-MM-dd). */
export function validDayString(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return raw;
}

function makeEntityCounts(inSource: number): ImportEntityCounts {
  return { inSource, create: 0, merge: 0, alreadyImported: 0, filtered: 0 };
}

/** The disposition table (docs/MOVING_IN_SPEC.md §4.2). */
export function importFieldDisposition(
  field: string,
): { disposition: ImportFieldDisposition; note: string | null } {
  if (IMPORT_FILL_MAPPED_FIELDS.has(field)) {
    return { disposition: "mapped", note: null };
  }
  switch (field) {
    case "sourceURL":
      return { disposition: "transformed", note: "Added to notes as a link." };
    case "refs":
      return { disposition: "mapped", note: null };
    case "completedAt":
      return {
        disposition: "transformed",
        note: "Completed tasks show the import day in the Logbook.",
      };
    default:
      return { disposition: "mapped", note: null };
  }
}

export function planHasWork(plan: ImportPlan): boolean {
  return (
    plan.areas.some((a) => a.action === "create") ||
    plan.projects.some((p) => p.action === "create") ||
    plan.headings.length > 0 ||
    plan.tasks.length > 0
  );
}

export function planImport(
  bundle: ImportBundle,
  existing: ImportExisting,
  options: ImportOptions = DEFAULT_IMPORT_OPTIONS,
  config: PlanImportConfig = {},
): ImportPlan {
  validateImportBundle(bundle);
  if (isImportBundleEmpty(bundle)) {
    throw new ImportError("emptySource");
  }

  const batchID = config.batchID ?? crypto.randomUUID();
  const idGenerator = config.idGenerator ?? (() => generateShortcode(6));
  const canParseRef = config.canParseRef ?? defaultCanParseRef;

  const app = bundle.source.app;
  const account = bundle.source.account ?? null;
  const keyOf = (entity: ImportEntity, sourceId: string) =>
    lineageKeyString({ app, account, entity, sourceId });

  const takenIDs = new Set<string>([
    ...existing.areas.map((a) => a.id),
    ...existing.projects.map((p) => p.id),
  ]);
  const freshID = (): string => {
    let id = idGenerator();
    while (takenIDs.has(id)) id = idGenerator();
    takenIDs.add(id);
    return id;
  };

  let danglingReferences = 0;

  // ---- Areas ----
  const areaCounts = makeEntityCounts(bundle.areas.length);
  const areaIDBySource = new Map<string, string>();
  const plannedAreas: ImportPlannedArea[] = [];
  const areasByTitle = new Map<string, string>();
  for (const area of existing.areas) {
    const norm = normalizedTitle(area.title);
    if (!areasByTitle.has(norm)) areasByTitle.set(norm, area.id);
  }

  for (const area of orderedByPosition(bundle.areas)) {
    const prior = existing.lineage.get(keyOf("area", area.sourceId));
    if (prior !== undefined) {
      if (existing.liveAreaIDs.has(prior)) {
        areaIDBySource.set(area.sourceId, prior);
        areaCounts.alreadyImported += 1;
        continue;
      }
      if (!options.reimportDeleted) {
        areaCounts.filtered += 1;
        continue;
      }
    }
    if (options.mergeMatchingTitles) {
      const match = areasByTitle.get(normalizedTitle(area.title));
      if (match !== undefined) {
        areaIDBySource.set(area.sourceId, match);
        plannedAreas.push({
          sourceId: area.sourceId,
          title: area.title,
          notes: null,
          emoji: null,
          septenaID: match,
          action: "merge",
        });
        areaCounts.merge += 1;
        continue;
      }
    }
    const id = freshID();
    areaIDBySource.set(area.sourceId, id);
    plannedAreas.push({
      sourceId: area.sourceId,
      title: area.title,
      notes: area.notes ?? null,
      emoji: area.emoji ?? null,
      septenaID: id,
      action: "create",
    });
    areaCounts.create += 1;
  }

  // ---- Projects ----
  const projectCounts = makeEntityCounts(bundle.projects.length);
  const projectIDBySource = new Map<string, string>();
  const plannedProjects: ImportPlannedProject[] = [];

  for (const project of orderedByPosition(bundle.projects)) {
    const areaID = project.area ? (areaIDBySource.get(project.area) ?? null) : null;
    const prior = existing.lineage.get(keyOf("project", project.sourceId));
    if (prior !== undefined) {
      if (existing.liveProjectIDs.has(prior)) {
        projectIDBySource.set(project.sourceId, prior);
        projectCounts.alreadyImported += 1;
        continue;
      }
      if (!options.reimportDeleted) {
        projectCounts.filtered += 1;
        continue;
      }
    }
    if (
      (project.status === "done" && !options.includeCompleted) ||
      (project.status === "cancelled" && !options.includeCancelled)
    ) {
      projectCounts.filtered += 1;
      continue;
    }
    if (options.mergeMatchingTitles) {
      const norm = normalizedTitle(project.title);
      const match = existing.projects.find(
        (p) => normalizedTitle(p.title) === norm && (p.area ?? null) === areaID,
      );
      if (match) {
        projectIDBySource.set(project.sourceId, match.id);
        plannedProjects.push({
          sourceId: project.sourceId,
          title: project.title,
          notes: null,
          status: "active",
          areaSeptenaID: match.area ?? null,
          septenaID: match.id,
          action: "merge",
        });
        projectCounts.merge += 1;
        continue;
      }
    }
    const id = freshID();
    projectIDBySource.set(project.sourceId, id);
    plannedProjects.push({
      sourceId: project.sourceId,
      title: project.title,
      notes: project.notes ?? null,
      status: project.status,
      areaSeptenaID: areaID,
      septenaID: id,
      action: "create",
    });
    projectCounts.create += 1;
  }

  // ---- Headings ----
  const headingCounts = makeEntityCounts(bundle.headings.length);
  const plannedHeadings: ImportPlannedHeading[] = [];
  const newHeadingSources = new Set<string>();
  const existingHeadingBySource = new Map<string, string>();

  orderedByPosition(bundle.headings).forEach((heading, index) => {
    const prior = existing.lineage.get(keyOf("heading", heading.sourceId));
    if (prior !== undefined) {
      if (existing.liveTaskIDs.has(prior)) {
        existingHeadingBySource.set(heading.sourceId, prior);
        headingCounts.alreadyImported += 1;
        return;
      }
      if (!options.reimportDeleted) {
        headingCounts.filtered += 1;
        return;
      }
    }
    const projectID = projectIDBySource.get(heading.project);
    if (projectID === undefined) {
      headingCounts.filtered += 1;
      return;
    }
    plannedHeadings.push({
      sourceId: heading.sourceId,
      title: heading.title,
      projectSeptenaID: projectID,
      position: heading.position ?? index,
    });
    newHeadingSources.add(heading.sourceId);
    headingCounts.create += 1;
  });

  // ---- Tasks ----
  const taskCounts = makeEntityCounts(bundle.tasks.length);
  const plannedTasks: ImportPlannedTask[] = [];
  const fieldCounts = new Map<string, number>();
  const saw = (field: string) => fieldCounts.set(field, (fieldCounts.get(field) ?? 0) + 1);

  orderedByPosition(bundle.tasks).forEach((task, index) => {
    const prior = existing.lineage.get(keyOf("task", task.sourceId));
    if (prior !== undefined) {
      if (existing.liveTaskIDs.has(prior)) {
        taskCounts.alreadyImported += 1;
        return;
      }
      if (!options.reimportDeleted) {
        taskCounts.filtered += 1;
        return;
      }
    }
    if (
      (task.status === "done" && !options.includeCompleted) ||
      (task.status === "cancelled" && !options.includeCancelled) ||
      (task.trashed && !options.includeTrashed)
    ) {
      taskCounts.filtered += 1;
      return;
    }

    const projectID = task.project ? (projectIDBySource.get(task.project) ?? null) : null;
    let areaID = task.area ? (areaIDBySource.get(task.area) ?? null) : null;
    if (task.project != null && projectID === null) danglingReferences += 1;
    if (projectID !== null) areaID = null;

    let headingSourceId: string | null = null;
    let existingHeadingID: string | null = null;
    if (task.heading != null) {
      if (newHeadingSources.has(task.heading)) {
        headingSourceId = task.heading;
      } else if (existingHeadingBySource.has(task.heading)) {
        existingHeadingID = existingHeadingBySource.get(task.heading)!;
      } else {
        danglingReferences += 1;
      }
    }

    const noteParts: string[] = [];
    if (task.notes && task.notes.length > 0) noteParts.push(task.notes);
    if (task.checklist && task.checklist.length > 0) saw("checklist");
    if (task.tags && task.tags.length > 0) saw("tags");
    if (task.starred === true) saw("starred");

    const refs: ImportTaskRef[] = (task.refs ?? []).map((r) => ({
      key: r.key,
      role: r.role ?? null,
      snapshot: r.snapshot
        ? {
            title: r.snapshot.title ?? null,
            subtitle: r.snapshot.subtitle ?? null,
            date: r.snapshot.date ?? null,
            url: r.snapshot.url ?? null,
            rawId: r.snapshot.rawId ?? null,
            account: r.snapshot.account ?? null,
          }
        : null,
    }));
    if (task.sourceURL && task.sourceURL.length > 0) {
      if (canParseRef(task.sourceURL)) {
        refs.push({ key: task.sourceURL, role: "from", snapshot: null });
      } else {
        saw("sourceURL");
        noteParts.push(task.sourceURL);
      }
    }
    if (refs.length > 0) saw("refs");
    if (task.reminder != null) saw("reminder");
    if (task.recurrence != null) saw("recurrence");
    if (task.completedAt != null && task.status === "done") saw("completedAt");

    const recurrence: ImportRecurrence | null = task.recurrence
      ? {
          unit: task.recurrence.unit,
          interval: task.recurrence.interval,
          afterCompletion: task.recurrence.afterCompletion,
          weekdays: task.recurrence.weekdays ?? null,
          monthDay: task.recurrence.monthDay ?? null,
          ordinalWeekday: task.recurrence.ordinalWeekday ?? null,
        }
      : null;

    plannedTasks.push({
      sourceId: task.sourceId,
      title: task.title,
      notes: noteParts.length === 0 ? null : noteParts.join("\n\n"),
      areaSeptenaID: areaID,
      projectSeptenaID: projectID,
      headingSourceId,
      existingHeadingID,
      status: task.status,
      trashed: task.trashed,
      today: task.today,
      scheduled: validDayString(task.scheduled),
      deadline: validDayString(task.deadline),
      position: task.position ?? index,
      reminder: task.reminder ?? null,
      recurrence,
      refs,
      checklist: task.checklist ?? [],
      tags: task.tags ?? [],
      starred: task.starred === true,
    });
    taskCounts.create += 1;
  });

  const fields: ImportFieldReport[] = Array.from(fieldCounts.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([field, count]) => {
      const { disposition, note } = importFieldDisposition(field);
      return { field, disposition, count, note };
    });

  const report: ImportReport = {
    counts: {
      area: areaCounts,
      project: projectCounts,
      heading: headingCounts,
      task: taskCounts,
    },
    fields,
    danglingReferences,
    adapterUnsupported: bundle.unsupported,
  };

  return {
    batchID,
    source: bundle.source,
    options,
    areas: plannedAreas,
    projects: plannedProjects,
    headings: plannedHeadings,
    tasks: plannedTasks,
    report,
    bundle,
  };
}
