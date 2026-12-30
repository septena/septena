import { Icon, List } from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import type { TaskItem } from "@septena/client";
import { TaskRow } from "./components/TaskRow";
import { useContainers } from "./hooks/useContainers";
import { errorMessage, getSeptenaClient } from "./lib/client";
import { formatDayHeading } from "./lib/dates";
import { COPY } from "./lib/registry";

export default function UpcomingCommand() {
  const { data, isLoading, error, revalidate } = useCachedPromise(async () => {
    const client = getSeptenaClient();
    const res = await client.list("upcoming", { limit: 100 });
    return res.tasks ?? [];
  }, []);
  const { projects, areas } = useContainers();
  const tasks = data ?? [];

  const groups = new Map<string, TaskItem[]>();
  for (const task of tasks) {
    const day = task.scheduled ?? task.deadline ?? "Later";
    const list = groups.get(day) ?? [];
    list.push(task);
    groups.set(day, list);
  }

  return (
    <List
      isLoading={isLoading}
      searchBarPlaceholder={`Filter ${COPY.destinations.upcoming}…`}
    >
      {error && (
        <List.EmptyView
          icon={Icon.ExclamationMark}
          title="Could not load Upcoming"
          description={errorMessage(error)}
        />
      )}
      {!error && !isLoading && tasks.length === 0 && (
        <List.EmptyView icon={Icon.Calendar} title="Nothing scheduled" />
      )}
      {Array.from(groups.entries()).map(([day, items]) => (
        <List.Section
          key={day}
          title={formatDayHeading(day)}
          subtitle={String(items.length)}
        >
          {items.map((task) => (
            <TaskRow
              key={task.id}
              task={task}
              projects={projects}
              areas={areas}
              onMutate={revalidate}
            />
          ))}
        </List.Section>
      ))}
    </List>
  );
}
