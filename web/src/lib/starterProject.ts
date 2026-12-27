import { FIRST_RUN, registryText } from "@/lib/generated/registries";
import type { WebSyncEngine } from "@/lib/sync/engine";
import type { StarterLaterTask, StarterMark } from "@/lib/sync/starterOnSignIn";

/**
 * The "Welcome to Septena" starter project (#812, registry/surfaces.json `firstRun.starterProject`), as on
 * Apple (`StarterProject`) and Android (`StarterProject.kt`): a real, deletable project with real tasks, one
 * of them carrying a seeded Discuss question with tap-to-answer options.
 *
 * The caller seeds it once per account: when a new user finishes the first run and the account shows no
 * prior use (no `onboardedAt`; an agent's tasks do not count, #1584). The same finish stamps `onboardedAt`, so it never seeds again.
 * Local mode seeds it before the device knows an account; `starterMarkFor` records what it seeded, so the
 * first sign-in can drop it untouched from an account that already had its welcome (#943).
 */
interface StarterTask {
  key: string;
  title: string;
  detail?: string;
  today?: boolean;
  /** Starts in the Inbox, with no project, so the Inbox band shows on the first screen (ADR 0087). */
  inbox?: boolean;
  /** `signedIn`: only for an account (local mode has no agents and no second device). */
  requires?: string;
  discuss?: { body: string; options: readonly { label: string }[] };
}

export async function seedStarterProject(
  engine: WebSyncEngine,
  language: string,
  options?: { includeAgentTask?: boolean; signedIn?: boolean },
): Promise<{ projectId: string; taskIds: string[]; later: StarterLaterTask[] }> {
  const includeAgentTask = options?.includeAgentTask ?? true;
  const signedIn = options?.signedIn ?? true;
  const starter = FIRST_RUN.starterProject;
  const t = (s: string) => registryText(s, language);
  const project = await engine.createProject(t(starter.title));
  await engine.updateProject(project, { notes: t(starter.body) });
  const tasks: readonly StarterTask[] = starter.tasks;
  const taskIds: string[] = [];
  const later: StarterLaterTask[] = [];
  for (const item of tasks) {
    // No account yet: the first sign-in adds the task (`starterTasksToAdd`).
    if (item.requires === "signedIn" && !signedIn) {
      later.push({ title: t(item.title), ...(item.detail ? { notes: t(item.detail) } : {}) });
      continue;
    }
    if (item.key === "agent" && !includeAgentTask) continue;
    const task = await engine.createTask({
      title: t(item.title),
      notes: item.detail ? t(item.detail) : undefined,
      today: item.today === true,
      project: item.inbox ? undefined : project.id,
    });
    taskIds.push(task.id);
    if (item.discuss && item.discuss.options.length > 0) {
      await engine.appendProviderQuestion(task.id, t(item.discuss.body), item.discuss.options.map((o) => t(o.label)));
    }
  }
  return { projectId: project.id, taskIds, later };
}

/** The mark local mode keeps for the starter project it seeded (`sync/starterOnSignIn.ts`, #943). */
export function starterMarkFor(engine: WebSyncEngine, seeded: { projectId: string; taskIds: string[]; later: StarterLaterTask[] }): StarterMark | null {
  const project = engine.getState().snapshot.projects.find((p) => p.id === seeded.projectId);
  if (!project) return null;
  return {
    projectId: seeded.projectId,
    taskIds: seeded.taskIds,
    title: project.title,
    notes: project.notes ?? null,
    later: seeded.later,
    seededAt: new Date().toISOString(),
  };
}
