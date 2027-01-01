// Todoist -> ImportBundle adapter (docs/MOVING_IN_SPEC.md §3 & §7,
// mirrors SeptenaCore/Import/Adapters/TodoistImportSource.swift).
//
// Reads the user's Todoist account with one POST https://api.todoist.com/api/v1/sync
// (read-only full sync). The pasted token lives only for this call: it is never
// stored, never logged, and never sent to Septena's server.

import {
  IMPORT_BUNDLE_FORMAT,
  IMPORT_BUNDLE_VERSION,
  type ImportArea,
  type ImportBundle,
  type ImportCoverage,
  type ImportHeading,
  type ImportJSON,
  type ImportOriginal,
  type ImportProject,
  type ImportRecurrence,
  type ImportReminder,
  type ImportTask,
  type ImportUnsupported,
} from "./bundle.ts";
import { parseTodoistRepeat, type TodoistRepeat } from "./todoistRepeat.ts";

export const TODOIST_SOURCE_ID = "todoist";
export const TODOIST_ADAPTER_ID = "todoist-api-v1@1";
export const TODOIST_SYNC_URL = "https://api.todoist.com/api/v1/sync";
export const TODOIST_TOKEN_SETTINGS_URL =
  "https://app.todoist.com/app/settings/integrations/developer";

export const TODOIST_COVERAGE: readonly ImportCoverage[] = [
  { field: "projects", disposition: "mapped", note: "A project with sub-projects becomes an area." },
  { field: "sections", disposition: "mapped" },
  { field: "subtasks", disposition: "transformed", note: "Sub-tasks become tasks right after their parent." },
  { field: "description", disposition: "mapped" },
  { field: "comments", disposition: "transformed", note: "Comments and their file links are added to the notes." },
  { field: "due", disposition: "mapped", note: "The due date becomes the scheduled day; a due time becomes a reminder." },
  { field: "deadline", disposition: "mapped" },
  { field: "recurrence", disposition: "mapped", note: "Repeats Septena can read from the due text." },
  { field: "labels", disposition: "mapped" },
  { field: "priority", disposition: "mapped", note: "Priority 1 tasks are starred." },
  { field: "order", disposition: "mapped" },
  { field: "completedTasks", disposition: "unsupported", note: "Completed tasks stay in Todoist." },
  { field: "duration", disposition: "unsupported" },
  { field: "assignee", disposition: "unsupported", note: "Shared-project assignees are not imported." },
];

export type TodoistImportErrorCode =
  | "missingToken"
  | "tokenRefused"
  | "rateLimited"
  | "http"
  | "network";

export class TodoistImportError extends Error {
  readonly code: TodoistImportErrorCode;
  readonly status?: number;

  constructor(code: TodoistImportErrorCode, status?: number) {
    super(TodoistImportError.defaultMessage(code, status));
    this.name = "TodoistImportError";
    this.code = code;
    this.status = status;
  }

  private static defaultMessage(code: TodoistImportErrorCode, status?: number): string {
    switch (code) {
      case "missingToken":
        return "Paste your Todoist API token first.";
      case "tokenRefused":
        return "Todoist did not accept this token. Copy it again from Todoist and try again.";
      case "rateLimited":
        return "Todoist asked Septena to wait. Try again in a minute.";
      case "http":
        return `Todoist could not be read (error ${status ?? 0}). Try again later.`;
      case "network":
        return "Could not reach Todoist. Check your connection and try again.";
    }
  }
}

type JSONObj = Record<string, ImportJSON>;

function isObj(v: ImportJSON | undefined): v is JSONObj {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** A string field; Todoist ids are strings, but older rows can carry numbers. */
function strField(row: JSONObj, key: string): string | null {
  const v = row[key];
  if (typeof v === "string") return v;
  if (typeof v === "number" && Number.isFinite(v)) {
    return Math.round(v) === v ? String(Math.trunc(v)) : String(v);
  }
  return null;
}

function numField(row: JSONObj, key: string): number | null {
  const v = row[key];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function boolField(row: JSONObj, key: string): boolean {
  return row[key] === true;
}

function orderValue(row: JSONObj, key: string): number {
  return numField(row, key) ?? 0;
}

function formatIsoSeconds(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

function parseIsoDate(raw: string | null): string | null {
  if (!raw) return null;
  const ms = Date.parse(raw);
  if (Number.isNaN(ms)) return null;
  return formatIsoSeconds(new Date(ms));
}

function buildNotes(description: string | null, comments: readonly JSONObj[]): string | null {
  const parts: string[] = [];
  if (description && description.length > 0) parts.push(description);
  for (const comment of comments) {
    const lines: string[] = [];
    const content = strField(comment, "content");
    if (content && content.length > 0) lines.push(content);
    const file = isObj(comment.file_attachment) ? comment.file_attachment : null;
    const url = file ? strField(file, "file_url") : null;
    if (file && url) {
      const name = strField(file, "file_name") ?? url;
      lines.push(`${name}: ${url}`);
    }
    if (lines.length > 0) parts.push(lines.join("\n"));
  }
  return parts.length === 0 ? null : parts.join("\n\n");
}

/**
 * A due or reminder date with a time: `YYYY-MM-DDTHH:MM:SS` is floating,
 * a trailing `Z` is a fixed moment. A date without a time has no reminder.
 */
export function todoistReminderFromDue(date: string): ImportReminder | null {
  if (date.length < 16 || date[10] !== "T") return null;
  if (date.endsWith("Z")) {
    const seconds = date.length >= 19 ? date.slice(0, 19) : `${date.slice(0, 16)}:00`;
    return { fireAt: `${seconds}Z`, mode: "fixed" };
  }
  return { fireAt: date.slice(0, 16), mode: "floating" };
}

function toImportRecurrence(rule: TodoistRepeat): ImportRecurrence {
  return {
    unit: rule.unit,
    interval: rule.interval,
    afterCompletion: rule.afterCompletion,
    weekdays: rule.weekdays,
    monthDay: rule.monthDay,
    ordinalWeekday:
      rule.ordinal !== null && rule.ordinalWeekday !== null
        ? { ordinal: rule.ordinal, weekday: rule.ordinalWeekday }
        : null,
  };
}

/**
 * Builds an ImportBundle v1 from a Todoist full-sync JSON payload.
 * Pure, so a saved response replays the exact same bundle.
 */
export function buildTodoistBundle(
  payload: JSONObj,
  now: Date | string = new Date(),
): ImportBundle {
  const exportedAt = typeof now === "string" ? now : formatIsoSeconds(now);

  const live = (key: string): JSONObj[] => {
    const arr = payload[key];
    if (!Array.isArray(arr)) return [];
    return arr
      .filter(isObj)
      .filter((row) => !boolField(row, "is_deleted") && !boolField(row, "is_archived"));
  };

  const allProjects = live("projects");
  const sections = live("sections").sort(
    (a, b) => orderValue(a, "section_order") - orderValue(b, "section_order"),
  );
  const items = live("items");
  const comments = live("notes");
  const reminders = live("reminders");
  const unsupported: ImportUnsupported[] = [];

  const byID = new Map<string, JSONObj>();
  for (const p of allProjects) {
    const id = strField(p, "id");
    if (id !== null && !byID.has(id)) byID.set(id, p);
  }

  const inboxIDs = new Set<string>();
  for (const p of allProjects) {
    if (boolField(p, "inbox_project")) {
      const id = strField(p, "id");
      if (id !== null) inboxIDs.add(id);
    }
  }

  const childrenOf = new Map<string, JSONObj[]>();
  for (const p of allProjects) {
    const parentId = strField(p, "parent_id");
    if (parentId !== null && byID.has(parentId)) {
      const list = childrenOf.get(parentId) ?? [];
      list.push(p);
      childrenOf.set(parentId, list);
    }
  }
  for (const list of childrenOf.values()) {
    list.sort((a, b) => orderValue(a, "child_order") - orderValue(b, "child_order"));
  }

  // Depth first, siblings in Todoist order: a sub-project follows its parent.
  const orderedProjects: JSONObj[] = [];
  const placed = new Set<string>();
  const visitProject = (project: JSONObj) => {
    const id = strField(project, "id");
    if (id === null || placed.has(id)) return;
    placed.add(id);
    orderedProjects.push(project);
    const children = childrenOf.get(id);
    if (children) children.forEach(visitProject);
  };
  allProjects
    .filter((p) => {
      const parentId = strField(p, "parent_id");
      return parentId === null || !byID.has(parentId);
    })
    .sort((a, b) => orderValue(a, "child_order") - orderValue(b, "child_order"))
    .forEach(visitProject);

  const projectsWithTasks = new Set<string>();
  for (const item of items) {
    const pid = strField(item, "project_id");
    if (pid !== null) projectsWithTasks.add(pid);
  }
  const projectsWithSections = new Set<string>();
  for (const sec of sections) {
    const pid = strField(sec, "project_id");
    if (pid !== null) projectsWithSections.add(pid);
  }

  const rootOf = (project: JSONObj): JSONObj => {
    let current = project;
    const seen = new Set<string>();
    while (true) {
      const parent = strField(current, "parent_id");
      if (parent === null || seen.has(parent)) break;
      const next = byID.get(parent);
      if (!next) break;
      seen.add(parent);
      current = next;
    }
    return current;
  };

  const pathOf = (project: JSONObj): string => {
    const names: string[] = [];
    let current: JSONObj | undefined = project;
    const seen = new Set<string>();
    while (current) {
      const id = strField(current, "id");
      const parentId = strField(current, "parent_id");
      if (id === null || seen.has(id) || parentId === null) break;
      seen.add(id);
      names.unshift(strField(current, "name") ?? "");
      current = byID.get(parentId);
    }
    return names.join(" / ");
  };

  // Containers.
  const areas: ImportArea[] = [];
  const bundleProjects: ImportProject[] = [];
  const placement = new Map<string, { area: string | null; project: string | null }>();

  for (const project of orderedProjects) {
    const id = strField(project, "id");
    if (id === null || inboxIDs.has(id)) continue;
    const name = strField(project, "name") ?? "";
    const parentId = strField(project, "parent_id");
    const hasParent = parentId !== null && byID.has(parentId);

    if (!hasParent) {
      if ((childrenOf.get(id)?.length ?? 0) > 0) {
        const areaID = `area:${id}`;
        areas.push({
          sourceId: areaID,
          title: name,
          notes: null,
          emoji: null,
          position: areas.length,
          original: project,
        });
        if (projectsWithTasks.has(id) || projectsWithSections.has(id)) {
          bundleProjects.push({
            sourceId: id,
            title: name,
            area: areaID,
            notes: null,
            status: "active",
            completedAt: null,
            position: bundleProjects.length,
            original: project,
          });
          placement.set(id, { area: areaID, project: id });
        } else {
          placement.set(id, { area: areaID, project: null });
        }
      } else {
        bundleProjects.push({
          sourceId: id,
          title: name,
          area: null,
          notes: null,
          status: "active",
          completedAt: null,
          position: bundleProjects.length,
          original: project,
        });
        placement.set(id, { area: null, project: id });
      }
    } else {
      const top = rootOf(project);
      const topID = strField(top, "id");
      const areaID = topID !== null && !inboxIDs.has(topID) ? `area:${topID}` : null;
      bundleProjects.push({
        sourceId: id,
        title: pathOf(project),
        area: areaID,
        notes: null,
        status: "active",
        completedAt: null,
        position: bundleProjects.length,
        original: project,
      });
      placement.set(id, { area: areaID, project: id });
    }
  }

  // Sections.
  const headings: ImportHeading[] = [];
  let inboxSections = 0;
  for (const section of sections) {
    const id = strField(section, "id");
    const projectID = strField(section, "project_id");
    if (id === null || projectID === null) continue;
    const target = placement.get(projectID)?.project ?? null;
    if (target === null) {
      inboxSections += 1;
      continue;
    }
    headings.push({
      sourceId: id,
      title: strField(section, "name") ?? "",
      project: target,
      position: orderValue(section, "section_order"),
      original: section,
    });
  }
  const headingIDs = new Set(headings.map((h) => h.sourceId));
  if (inboxSections > 0) {
    unsupported.push({
      entity: "heading",
      field: "inboxSections",
      count: inboxSections,
      note: "Septena leaves out sections in the Todoist Inbox. Their tasks go to the Inbox.",
    });
  }

  // Comments, oldest first, per task.
  const commentsByTask = new Map<string, JSONObj[]>();
  for (const c of comments) {
    const itemId = strField(c, "item_id");
    if (itemId === null) continue;
    const list = commentsByTask.get(itemId) ?? [];
    list.push(c);
    commentsByTask.set(itemId, list);
  }
  for (const list of commentsByTask.values()) {
    list.sort((a, b) => {
      const pa = strField(a, "posted_at") ?? "";
      const pb = strField(b, "posted_at") ?? "";
      return pa < pb ? -1 : pa > pb ? 1 : 0;
    });
  }

  const absoluteReminder = new Map<string, JSONObj>();
  let otherReminders = 0;
  for (const r of reminders) {
    const type = strField(r, "type");
    if (type === "absolute") {
      const itemId = strField(r, "item_id");
      if (itemId !== null && !absoluteReminder.has(itemId)) {
        absoluteReminder.set(itemId, r);
      }
    } else {
      otherReminders += 1;
    }
  }
  if (otherReminders > 0) {
    unsupported.push({
      entity: "task",
      field: "reminder",
      count: otherReminders,
      note: "Relative and location reminders are not imported.",
    });
  }

  // Tasks: top-level by child_order, each followed by its sub-tasks (depth first).
  const itemIDs = new Set<string>();
  for (const item of items) {
    const id = strField(item, "id");
    if (id !== null) itemIDs.add(id);
  }
  const childItems = new Map<string, JSONObj[]>();
  const topItems: JSONObj[] = [];
  for (const item of items) {
    const parentId = strField(item, "parent_id");
    if (parentId !== null && itemIDs.has(parentId)) {
      const list = childItems.get(parentId) ?? [];
      list.push(item);
      childItems.set(parentId, list);
    } else {
      topItems.push(item);
    }
  }
  topItems.sort((a, b) => orderValue(a, "child_order") - orderValue(b, "child_order"));

  const orderedItems: JSONObj[] = [];
  const visitedItems = new Set<string>();
  const walkItem = (item: JSONObj) => {
    const id = strField(item, "id");
    if (id === null || visitedItems.has(id)) return;
    visitedItems.add(id);
    orderedItems.push(item);
    const children = [...(childItems.get(id) ?? [])].sort(
      (a, b) => orderValue(a, "child_order") - orderValue(b, "child_order"),
    );
    children.forEach(walkItem);
  };
  topItems.forEach(walkItem);

  let unreadRepeats = 0;
  const tasks: ImportTask[] = [];
  orderedItems.forEach((item, index) => {
    const id = strField(item, "id");
    if (id === null) return;
    const projectID = strField(item, "project_id");
    const place = projectID !== null ? placement.get(projectID) : undefined;
    const due = isObj(item.due) ? item.due : null;
    const dueDate = due ? strField(due, "date") : null;
    let reminder = dueDate ? todoistReminderFromDue(dueDate) : null;
    if (!reminder) {
      const absRem = absoluteReminder.get(id);
      const absDue = absRem && isObj(absRem.due) ? absRem.due : null;
      const alarm = absDue ? strField(absDue, "date") : null;
      if (alarm) reminder = todoistReminderFromDue(alarm);
    }

    let recurrence: ImportRecurrence | null = null;
    if (due && boolField(due, "is_recurring")) {
      const rawRule = strField(due, "string");
      const parsed = rawRule ? parseTodoistRepeat(rawRule) : null;
      if (parsed) {
        recurrence = toImportRecurrence(parsed);
      } else {
        unreadRepeats += 1;
      }
    }

    const rawLabels = Array.isArray(item.labels)
      ? item.labels.filter((l): l is string => typeof l === "string")
      : [];
    const taskComments = commentsByTask.get(id);
    const original: ImportOriginal = { ...item };
    if (taskComments && taskComments.length > 0) {
      original.comments = taskComments;
    }

    const sectionId = strField(item, "section_id");
    const deadlineObj = isObj(item.deadline) ? item.deadline : null;
    const deadlineDate = deadlineObj ? strField(deadlineObj, "date") : null;

    tasks.push({
      sourceId: id,
      title: strField(item, "content") ?? "",
      notes: buildNotes(strField(item, "description"), taskComments ?? []),
      area: place && place.project === null ? place.area : null,
      project: place ? place.project : null,
      heading: sectionId !== null && headingIDs.has(sectionId) ? sectionId : null,
      status: boolField(item, "checked") ? "done" : "open",
      trashed: false,
      today: false,
      scheduled: dueDate ? dueDate.slice(0, 10) : null,
      deadline: deadlineDate ? deadlineDate.slice(0, 10) : null,
      completedAt: parseIsoDate(strField(item, "completed_at")),
      createdAt: parseIsoDate(strField(item, "added_at")),
      position: index,
      reminder,
      recurrence,
      checklist: null,
      tags: rawLabels.length > 0 ? rawLabels : null,
      starred: numField(item, "priority") === 4 ? true : null,
      sourceURL: `https://app.todoist.com/app/task/${id}`,
      refs: null,
      original,
    });
  });

  if (unreadRepeats > 0) {
    unsupported.push({
      entity: "task",
      field: "recurrence",
      count: unreadRepeats,
      note: "Septena could not read these repeat rules. The tasks import once, without repeating.",
    });
  }

  const user = isObj(payload.user) ? payload.user : null;
  const account = (user ? strField(user, "email") ?? strField(user, "full_name") : null) ?? null;

  return {
    format: IMPORT_BUNDLE_FORMAT,
    version: IMPORT_BUNDLE_VERSION,
    source: {
      app: TODOIST_SOURCE_ID,
      adapter: TODOIST_ADAPTER_ID,
      account,
      exportedAt,
    },
    areas,
    projects: bundleProjects,
    headings,
    tasks,
    unsupported,
  };
}

/**
 * Fetches a full read-only sync directly from Todoist API v1 and returns an
 * ImportBundle. The token is never persisted, logged, or sent to Septena's server.
 */
export async function fetchTodoistBundle(
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ImportBundle> {
  const trimmed = token.trim();
  if (!trimmed) throw new TodoistImportError("missingToken");

  const body = new URLSearchParams({
    sync_token: "*",
    resource_types: '["user","projects","sections","items","notes","reminders"]',
  }).toString();

  let response: Response;
  try {
    response = await fetchImpl(TODOIST_SYNC_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${trimmed}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
    });
  } catch {
    throw new TodoistImportError("network");
  }

  if (response.status === 401 || response.status === 403) {
    throw new TodoistImportError("tokenRefused", response.status);
  }
  if (response.status === 429) {
    throw new TodoistImportError("rateLimited", response.status);
  }
  if (response.status !== 200) {
    throw new TodoistImportError("http", response.status);
  }

  const payload = (await response.json()) as ImportJSON;
  if (!isObj(payload)) {
    throw new TodoistImportError("http", response.status);
  }
  return buildTodoistBundle(payload);
}
