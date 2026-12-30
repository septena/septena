import { Icon, List } from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import { TaskRow } from "./components/TaskRow";
import { useContainers } from "./hooks/useContainers";
import { errorMessage, getSeptenaClient } from "./lib/client";
import { COPY } from "./lib/registry";

export default function InboxCommand() {
  const { data, isLoading, error, revalidate } = useCachedPromise(async () => {
    const client = getSeptenaClient();
    const res = await client.list("inbox", { limit: 100 });
    return res.tasks ?? [];
  }, []);
  const { projects, areas } = useContainers();
  const tasks = data ?? [];

  return (
    <List
      isLoading={isLoading}
      searchBarPlaceholder={`Filter ${COPY.destinations.inbox}…`}
    >
      {error && (
        <List.EmptyView
          icon={Icon.ExclamationMark}
          title="Could not load Inbox"
          description={errorMessage(error)}
        />
      )}
      {!error && !isLoading && tasks.length === 0 && (
        <List.EmptyView icon={Icon.Tray} title="Inbox is clear" />
      )}
      {tasks.map((task) => (
        <TaskRow
          key={task.id}
          task={task}
          projects={projects}
          areas={areas}
          onMutate={revalidate}
        />
      ))}
    </List>
  );
}
