// Which places a Move list leaves out: the place every selected task is already in.
// One rule for the row menu's Move submenu and the Move picker. The web twin of Apple
// `SeptenaCore` `TaskMovePlaces`, Android `TaskMovePlaces.kt` and the desktop move dialog.
// A project holds its tasks with no area of their own, so an area is "where the task is"
// only when no project is set.

export interface Filing {
  area?: string | null;
  project?: string | null;
}

/** Inbox is the place of an unfiled task, on Today or not. */
export function hidesInbox(filings: Filing[]): boolean {
  return filings.length > 0 && filings.every((f) => !f.area && !f.project);
}

export function hidesArea(id: string, filings: Filing[]): boolean {
  return filings.length > 0 && filings.every((f) => !f.project && f.area === id);
}

export function hidesProject(id: string, filings: Filing[]): boolean {
  return filings.length > 0 && filings.every((f) => f.project === id);
}
