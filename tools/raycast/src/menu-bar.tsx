import {
  Icon,
  Keyboard,
  launchCommand,
  LaunchType,
  MenuBarExtra,
  open,
} from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import { taskUrl } from "@septena/client";
import { errorMessage, getSeptenaClient } from "./lib/client";
import { COPY } from "./lib/registry";

export default function MenuBarCommand() {
  const { data, isLoading, error } = useCachedPromise(async () => {
    const client = getSeptenaClient();
    const res = await client.list("today", { limit: 20 });
    return res.tasks ?? [];
  }, []);

  const tasks = data ?? [];
  const count = tasks.length;

  return (
    <MenuBarExtra
      icon={Icon.CheckCircle}
      title={count > 0 ? String(count) : undefined}
      tooltip={`Septena: ${count} on ${COPY.destinations.today}`}
      isLoading={isLoading}
    >
      {error ? (
        <MenuBarExtra.Item
          title="Could not load Today"
          subtitle={errorMessage(error)}
        />
      ) : tasks.length === 0 ? (
        <MenuBarExtra.Item title="Today is clear" />
      ) : (
        <MenuBarExtra.Section title={COPY.destinations.today}>
          {tasks.slice(0, 8).map((task) => {
            const link = taskUrl(task.id);
            return (
              <MenuBarExtra.Item
                key={task.id}
                title={task.title}
                onAction={() => {
                  if (link) void open(link);
                }}
              />
            );
          })}
        </MenuBarExtra.Section>
      )}
      <MenuBarExtra.Section>
        <MenuBarExtra.Item
          title={COPY.actions.newTask}
          icon={Icon.Plus}
          shortcut={Keyboard.Shortcut.Common.New}
          onAction={() =>
            void launchCommand({
              name: "add-task",
              type: LaunchType.UserInitiated,
            })
          }
        />
        <MenuBarExtra.Item
          title={`Open ${COPY.destinations.today}`}
          icon={Icon.Sun}
          onAction={() =>
            void launchCommand({
              name: "today",
              type: LaunchType.UserInitiated,
            })
          }
        />
      </MenuBarExtra.Section>
    </MenuBarExtra>
  );
}
