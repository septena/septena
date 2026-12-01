import { FIRST_RUN, registryText } from "@/lib/generated/registries";
import type { WebSyncEngine } from "@/lib/sync/engine";

/**
 * The "Welcome to Septena" starter project (#812, registry/surfaces.json `firstRun.starterProject`), as on
 * Apple (`StarterProject`) and Android (`StarterProject.kt`): a real, deletable project with real tasks, one
 * of them carrying a seeded Discuss question with tap-to-answer options.
 *
 * The caller seeds it once per account: when a new user finishes the first run and the account shows no
 * prior use (no `onboardedAt`, no tasks). The same finish stamps `onboardedAt`, so it never seeds again.
 */
interface StarterTask {
  key: string;
  title: string;
  detail?: string;
  today?: boolean;
  discuss?: { body: string; options: readonly { label: string }[] };
}

export async function seedStarterProject(
  engine: WebSyncEngine,
  language: string,
  options?: { includeAgentTask?: boolean },
): Promise<void> {
  const includeAgentTask = options?.includeAgentTask ?? true;
  const starter = FIRST_RUN.starterProject;
  const t = (s: string) => registryText(s, language);
  const project = await engine.createProject(t(starter.title));
  await engine.updateProject(project, { notes: t(starter.body) });
  const tasks: readonly StarterTask[] = starter.tasks;
  for (const item of tasks) {
    if (item.key === "agent" && !includeAgentTask) continue;
    const task = await engine.createTask({
      title: t(item.title),
      notes: item.detail ? t(item.detail) : undefined,
      today: item.today === true,
      project: project.id,
    });
    if (item.discuss && item.discuss.options.length > 0) {
      await engine.appendProviderQuestion(task.id, t(item.discuss.body), item.discuss.options.map((o) => t(o.label)));
    }
  }
}
