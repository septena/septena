import { Icon, List } from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import { TaskRow } from "./components/TaskRow";
import { useContainers } from "./hooks/useContainers";
import { errorMessage, getSeptenaClient } from "./lib/client";
import { COPY } from "./lib/registry";

export default function TodayCommand() {
  const { data, isLoading, error, revalidate } = useCachedPromise(async () => {
    const client = getSeptenaClient();
    const res = await client.list("today", { limit: 100 });
    return res.tasks ?? [];
  }, []);
  const { projects, areas } = useContainers();

  const tasks = data ?? [];
  const inboxTasks = tasks.filter((task) => task.inbox);
  const todayTasks = tasks.filter((task) => !task.inbox);

  return (
    <List
      isLoading={isLoading}
      searchBarPlaceholder={`Filter ${COPY.destinations.today}…`}
    >
      {error && (
        <List.EmptyView
          icon={Icon.ExclamationMark}
          title="Could not load Today"
          description={errorMessage(error)}
        />
      )}
      {!error && !isLoading && tasks.length === 0 && (
        <List.EmptyView icon={Icon.CheckCircle} title="Today is clear" />
      )}
      {inboxTasks.length > 0 && (
        <List.Section
          title={COPY.destinations.inbox}
          subtitle={String(inboxTasks.length)}
        >
          {inboxTasks.map((task) => (
            <TaskRow
              key={task.id}
              task={task}
              projects={projects}
              areas={areas}
              onMutate={revalidate}
            />
          ))}
        </List.Section>
      )}
      {todayTasks.length > 0 && (
        <List.Section
          title={COPY.destinations.today}
          subtitle={String(todayTasks.length)}
        >
          {todayTasks.map((task) => (
            <TaskRow
              key={task.id}
              task={task}
              projects={projects}
              areas={areas}
              onMutate={revalidate}
            />
          ))}
        </List.Section>
      )}
    </List>
  );
}
