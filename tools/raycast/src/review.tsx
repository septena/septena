import { Icon, List } from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import { TaskRow } from "./components/TaskRow";
import { useContainers } from "./hooks/useContainers";
import { errorMessage, getSeptenaClient } from "./lib/client";
import { COPY } from "./lib/registry";

export default function ReviewCommand() {
  const { data, isLoading, error, revalidate } = useCachedPromise(async () => {
    const client = getSeptenaClient();
    const res = await client.list("review", { limit: 100 });
    return res.tasks ?? [];
  }, []);
  const { projects, areas } = useContainers();
  const tasks = data ?? [];

  return (
    <List
      isLoading={isLoading}
      searchBarPlaceholder={`Filter ${COPY.destinations.review}…`}
    >
      {error && (
        <List.EmptyView
          icon={Icon.ExclamationMark}
          title="Could not load Review"
          description={errorMessage(error)}
        />
      )}
      {!error && !isLoading && tasks.length === 0 && (
        <List.EmptyView icon={Icon.CheckCircle} title="Nothing to review" />
      )}
      {tasks.map((task) => (
        <TaskRow
          key={task.id}
          task={task}
          projects={projects}
          areas={areas}
          isReview
          onMutate={revalidate}
        />
      ))}
    </List>
  );
}
