import { FIRST_RUN, REGISTRY_L10N, registryText } from "./generated/registries.ts";

/**
 * The button a starter task shows under its detail (#938, registry/surfaces.json
 * `firstRun.starterProject.tasks[].action`), as on Apple (`RegistryFirstRun.starterAction(forTitle:)`) and
 * Kotlin (`RegistryCatalog.starterTaskAction`). The seeded task row carries no starter key, so the action is
 * found by the task's title, in English or in any registry language.
 */
export interface StarterAction {
  /** The Settings page it opens (`settings.json` page id). */
  settingsPage: string;
  label: string;
}

interface StarterTaskWithAction {
  title: string;
  action?: { opens: string; label: string };
}

/** The Settings page id of `settings.<page id>`, or null. */
function settingsPageOf(opens: string): string | null {
  const m = /^settings\.([a-z_]+)$/.exec(opens);
  return m ? m[1] : null;
}

function titleIn(table: Record<string, unknown> | undefined, english: string): string | null {
  const entry = table?.[english];
  if (typeof entry === "string") return entry;
  if (entry && typeof entry === "object" && typeof (entry as { text?: unknown }).text === "string") {
    return (entry as { text: string }).text;
  }
  return null;
}

export function starterActionForTitle(title: string, lang = "en"): StarterAction | null {
  const wanted = title.trim();
  if (!wanted) return null;
  const tasks: readonly StarterTaskWithAction[] = FIRST_RUN.starterProject.tasks;
  for (const task of tasks) {
    if (!task.action) continue;
    const titles = new Set([task.title, ...Object.values(REGISTRY_L10N).map((table) => titleIn(table, task.title))]);
    if (!titles.has(wanted)) continue;
    const settingsPage = settingsPageOf(task.action.opens);
    if (!settingsPage) return null;
    return { settingsPage, label: registryText(task.action.label, lang) };
  }
  return null;
}
