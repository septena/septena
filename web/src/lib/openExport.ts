// Open-format export (ADR 0081, docs/OPEN_STANDARDS_SPEC.md section 4, docs/DATA_EXPORT_SPEC.md).
// JSCalendar, iCalendar (.ics) and todo.txt. Every task is converted by the shared core
// (taskToJscalendar, taskToVtodo, taskToTodotxt); this file only groups tasks by list and joins
// the core's output into files. No rule about a task lives here.

import { buildZip } from "./zip.ts";
import { orderByPosition } from "./listOrder.ts";
import type { AreaRow, ChecklistItemRow, ProjectRow, StoreSnapshot, TaskRow } from "./types";

export type OpenFormat = "jscalendar" | "ics" | "todotxt";

/** The core function that writes one task in each format. */
export const OPEN_EXPORT_FUNCTIONS: Record<OpenFormat, string> = {
  jscalendar: "taskToJscalendar",
  ics: "taskToVtodo",
  todotxt: "taskToTodotxt",
};

/** Calls one core function with a JSON object and returns its JSON result (`callCore` in the app). */
export type CoreCall = (fn: string, input: unknown) => unknown;

export interface OpenExportFile {
  filename: string;
  mimeType: string;
  data: string | Uint8Array;
}

export interface OpenExportResult {
  file: OpenExportFile;
  /** Tasks written. */
  exported: number;
  /** Tasks the core refused (for example a malformed date). They are left out, never half written. */
  skipped: number;
}

export interface OpenExportOptions {
  now?: Date;
  /** Title of the list that holds tasks with no project and no area. */
  noListTitle: string;
}

interface Group {
  key: string;
  title: string;
  tasks: TaskRow[];
}

const UID_SUFFIX = "@septena.app";
const PRODID = "-//Septena//Tasks//EN";

function byPosition<T extends { position?: number | null; title: string }>(a: T, b: T): number {
  const pa = a.position ?? Number.POSITIVE_INFINITY;
  const pb = b.position ?? Number.POSITIVE_INFINITY;
  if (pa !== pb) return pa < pb ? -1 : 1;
  return a.title.localeCompare(b.title);
}

/**
 * One group per list (rule `lists-are-collections`): a task goes in its project, else in its
 * area's list, else in the list for tasks with neither. Empty lists are left out. Deleted rows
 * and headings are not tasks.
 */
export function groupTasksByList(snapshot: StoreSnapshot, noListTitle: string): Group[] {
  const projects = snapshot.projects.filter((p) => !p.deletedAt);
  const areas = snapshot.areas.filter((a) => !a.deletedAt);
  const projectById = new Map(projects.map((p) => [p.id, p]));
  const areaById = new Map(areas.map((a) => [a.id, a]));
  const tasks = snapshot.tasks.filter((t) => !t.deletedAt && t.kind !== "heading");

  const groups = new Map<string, Group>();
  const put = (key: string, title: string, task: TaskRow) => {
    const group = groups.get(key) ?? { key, title, tasks: [] };
    group.tasks.push(task);
    groups.set(key, group);
  };
  for (const task of tasks) {
    const project = task.project ? projectById.get(task.project) : undefined;
    const area = task.area ? areaById.get(task.area) : undefined;
    if (project) put(`project-${project.id}`, project.title, task);
    else if (area) put(`area-${area.id}`, area.title, task);
    else put("none", noListTitle, task);
  }

  const order: Group[] = [];
  const take = (key: string) => {
    const group = groups.get(key);
    if (group) order.push(group);
  };
  orderByPosition(projects).forEach((p: ProjectRow) => take(`project-${p.id}`));
  orderByPosition(areas).forEach((a: AreaRow) => take(`area-${a.id}`));
  take("none");
  for (const group of order) group.tasks.sort(byPosition);
  return order;
}

/** Drops null, undefined and empty strings, so the core reads an absent value as absent. */
function present(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (value === null || value === undefined || value === "") continue;
    out[key] = value;
  }
  return out;
}

function checklistFor(task: TaskRow, items: Map<string, ChecklistItemRow[]>): Record<string, unknown>[] {
  return (items.get(task.id) ?? []).sort(byPosition).map((c) =>
    present({ id: c.id, title: c.title, checked: Boolean(c.checked), checkedAt: c.checkedAt, position: c.position }),
  );
}

function escapeText(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** Folds one content line at 75 octets, on a character boundary (RFC 5545 section 3.1). */
export function foldLine(line: string): string {
  const encoder = new TextEncoder();
  let out = "";
  let used = 0;
  let limit = 75;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    if (used + size > limit) {
      out += "\r\n ";
      used = 0;
      limit = 74;
    }
    out += ch;
    used += size;
  }
  return out + "\r\n";
}

function vtodoBlock(vcalendar: string): string {
  const start = vcalendar.indexOf("BEGIN:VTODO");
  const endMark = "END:VTODO";
  const end = vcalendar.indexOf(endMark);
  if (start < 0 || end < start) throw new Error("The core returned no VTODO.");
  return vcalendar.slice(start, end + endMark.length) + "\r\n";
}

function slug(title: string): string {
  const s = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return s || "list";
}

function uniqueNames(titles: string[], extension: string): string[] {
  const seen = new Map<string, number>();
  return titles.map((title) => {
    const base = slug(title);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return `${n === 1 ? base : `${base}-${n}`}.${extension}`;
  });
}

function dayOf(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function asString(value: unknown, key: string): string {
  const text = (value as Record<string, unknown> | null)?.[key];
  if (typeof text !== "string") throw new Error(`The core returned no ${key}.`);
  return text;
}

/** Builds one export file. `call` is the core (`callCore`); a test passes a stand-in. */
export function buildOpenExport(
  snapshot: StoreSnapshot,
  format: OpenFormat,
  call: CoreCall,
  options: OpenExportOptions,
): OpenExportResult {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const fn = OPEN_EXPORT_FUNCTIONS[format];
  const groups = groupTasksByList(snapshot, options.noListTitle);

  const checklists = new Map<string, ChecklistItemRow[]>();
  for (const item of snapshot.checklistItems) {
    if (item.deletedAt) continue;
    const list = checklists.get(item.taskId) ?? [];
    list.push(item);
    checklists.set(item.taskId, list);
  }
  const titleOf = new Map<string, string>();
  for (const t of snapshot.tasks) if (!t.deletedAt) titleOf.set(t.id, t.title);
  const projectTitle = new Map(snapshot.projects.map((p) => [p.id, p.title]));
  const areaTitle = new Map(snapshot.areas.map((a) => [a.id, a.title]));

  let skipped = 0;
  let exported = 0;
  let firstError: unknown = null;

  const convert = (task: TaskRow): unknown | null => {
    const input: Record<string, unknown> = { task: present({ ...task }), now: nowIso };
    const checklist = checklistFor(task, checklists);
    if (checklist.length > 0) input.checklist = checklist;
    if (format === "todotxt") {
      input.names = present({
        project: task.project ? projectTitle.get(task.project) : null,
        area: task.area ? areaTitle.get(task.area) : null,
        heading: task.heading ? titleOf.get(task.heading) : null,
      });
    }
    try {
      const out = call(fn, input);
      exported += 1;
      return out;
    } catch (error) {
      skipped += 1;
      firstError ??= error;
      return null;
    }
  };

  const finish = (file: OpenExportFile): OpenExportResult => {
    if (exported === 0 && skipped > 0) throw firstError;
    return { file, exported, skipped };
  };

  const date = dayOf(now);

  if (format === "jscalendar") {
    const out = groups.map((group) => ({
      "@type": "Group",
      uid: `${group.key}${UID_SUFFIX}`,
      title: group.title,
      entries: group.tasks
        .map((task) => convert(task))
        .filter((r) => r !== null)
        .map((r) => (r as { jscalendar: unknown }).jscalendar),
    }));
    return finish({
      filename: `septena-jscalendar-${date}.json`,
      mimeType: "application/jscalendar+json;charset=utf-8",
      data: JSON.stringify(out, null, 2) + "\n",
    });
  }

  if (format === "ics") {
    const calendars = (groups.length > 0 ? groups : [{ key: "none", title: options.noListTitle, tasks: [] }]).map(
      (group) => {
        let text = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:${PRODID}\r\n`;
        text += foldLine(`X-WR-CALNAME:${escapeText(group.title)}`);
        for (const task of group.tasks) {
          const out = convert(task);
          if (out !== null) text += vtodoBlock(asString(out, "vtodo"));
        }
        return { title: group.title, text: text + "END:VCALENDAR\r\n" };
      },
    );
    if (calendars.length === 1) {
      return finish({
        filename: `septena-${slug(calendars[0].title)}-${date}.ics`,
        mimeType: "text/calendar;charset=utf-8",
        data: calendars[0].text,
      });
    }
    const encoder = new TextEncoder();
    const names = uniqueNames(
      calendars.map((c) => c.title),
      "ics",
    );
    const zip = buildZip(
      calendars.map((c, i) => ({ name: names[i], data: encoder.encode(c.text) })),
      now,
    );
    return finish({ filename: `septena-ics-${date}.zip`, mimeType: "application/zip", data: zip });
  }

  // todo.txt: open tasks first, then done and cancelled, each in list order.
  const open: string[] = [];
  const closed: string[] = [];
  for (const group of groups) {
    for (const task of group.tasks) {
      const out = convert(task);
      if (out === null) continue;
      (task.status === "done" || task.status === "cancelled" ? closed : open).push(asString(out, "todotxt"));
    }
  }
  const lines = [...open, ...closed];
  return finish({
    filename: `septena-${date}.todo.txt`,
    mimeType: "text/plain;charset=utf-8",
    data: lines.length > 0 ? lines.join("\n") + "\n" : "",
  });
}
