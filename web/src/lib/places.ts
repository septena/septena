import type { ActiveDestination, TaskRow } from "./types";

type Filing = Pick<TaskRow, "area" | "project">;

/**
 * Filed directly in this place: the project, or the area with no project. Both
 * null asks for the Inbox (`SeptenaTask.isFiled` on Apple).
 */
export function isFiledIn(task: Filing, area: string | null, project: string | null): boolean {
  if (project) return task.project === project;
  return !task.project && (task.area ?? null) === area;
}

/** Every task is there already, so a Move to it does nothing (#1860). */
export function allFiledIn(tasks: Filing[], area: string | null, project: string | null): boolean {
  return tasks.length > 0 && tasks.every((t) => isFiledIn(t, area, project));
}

/** The open page is the task's own list, so a pill with its name repeats the title (#1859). */
export function isPageOf(destination: ActiveDestination, task: Filing): boolean {
  if (destination.kind === "project") return isFiledIn(task, null, destination.id);
  if (destination.kind === "area") return isFiledIn(task, destination.id, null);
  return false;
}
