import { Icon, List } from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import { useState } from "react";
import { TaskRow } from "./components/TaskRow";
import { useContainers } from "./hooks/useContainers";
import { errorMessage, getSeptenaClient } from "./lib/client";

type SearchStatus = "open" | "completed" | "all";

export default function SearchTasksCommand() {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<SearchStatus>("open");
  const { projects, areas } = useContainers();

  const { data, isLoading, error, revalidate } = useCachedPromise(
    async (q: string, s: SearchStatus) => {
      const trimmed = q.trim();
      if (!trimmed) return [];
      const client = getSeptenaClient();
      const res = await client.search(trimmed, { status: s, limit: 50 });
      return res.tasks ?? [];
    },
    [query, status],
    { keepPreviousData: true },
  );

  const tasks = data ?? [];

  return (
    <List
      isLoading={isLoading}
      searchText={query}
      onSearchTextChange={setQuery}
      throttle
      searchBarPlaceholder="Search Septena tasks…"
      searchBarAccessory={
        <List.Dropdown
          tooltip="Status"
          value={status}
          onChange={(value) => setStatus(value as SearchStatus)}
        >
          <List.Dropdown.Item value="open" title="Open" />
          <List.Dropdown.Item value="completed" title="Completed" />
          <List.Dropdown.Item value="all" title="All" />
        </List.Dropdown>
      }
    >
      {error && (
        <List.EmptyView
          icon={Icon.ExclamationMark}
          title="Search failed"
          description={errorMessage(error)}
        />
      )}
      {!error && !query.trim() && (
        <List.EmptyView
          icon={Icon.MagnifyingGlass}
          title="Type to search Septena"
        />
      )}
      {!error && query.trim() && !isLoading && tasks.length === 0 && (
        <List.EmptyView icon={Icon.MagnifyingGlass} title="No matching tasks" />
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
