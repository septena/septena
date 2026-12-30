import {
  Action,
  ActionPanel,
  Color,
  Icon,
  Keyboard,
  List,
  showToast,
  Toast,
} from "@raycast/api";
import {
  taskUrl,
  type AreaItem,
  type ProjectItem,
  type TaskItem,
} from "@septena/client";
import { getSeptenaClient, showServerError } from "../lib/client";
import { formatIsoDate } from "../lib/dates";
import { COPY } from "../lib/registry";
import { SendBackForm } from "./SendBackForm";

interface TaskRowProps {
  task: TaskItem;
  projects: ProjectItem[];
  areas: AreaItem[];
  isReview?: boolean;
  onMutate: () => void | Promise<void>;
}

export function TaskRow({
  task,
  projects,
  areas,
  isReview = false,
  onMutate,
}: TaskRowProps) {
  const link = taskUrl(task.id);
  const accessories: List.Item.Accessory[] = [];

  if (task.starred) {
    accessories.push({
      icon: { source: Icon.Star, tintColor: Color.Yellow },
      tooltip: "Starred",
    });
  }
  if (task.projectTitle) {
    accessories.push({ tag: task.projectTitle });
  } else if (task.areaTitle) {
    accessories.push({ tag: task.areaTitle });
  }
  if (task.scheduled) {
    accessories.push({
      text: task.scheduled,
      icon: Icon.Calendar,
      tooltip: `When: ${task.scheduled}`,
    });
  }
  if (task.deadline) {
    accessories.push({
      tag: { value: `Due ${task.deadline}`, color: Color.Red },
      tooltip: `Deadline: ${task.deadline}`,
    });
  }

  async function runAction(
    actionTitle: string,
    successTitle: string,
    fn: () => Promise<unknown>,
  ) {
    try {
      await fn();
      await showToast({
        style: Toast.Style.Success,
        title: successTitle,
        message: task.title,
      });
      await onMutate();
    } catch (error) {
      await showServerError(actionTitle, error);
    }
  }

  const client = getSeptenaClient();
  const isCompleted = task.status === "completed";

  return (
    <List.Item
      id={task.id}
      icon={isCompleted ? Icon.CheckCircle : Icon.Circle}
      title={task.title}
      subtitle={isReview && task.endStateNote ? task.endStateNote : undefined}
      accessories={accessories}
      actions={
        <ActionPanel>
          {isReview && (
            <ActionPanel.Section title={COPY.destinations.review}>
              <Action
                title={COPY.actions.accept}
                icon={Icon.CheckCircle}
                onAction={() =>
                  runAction(COPY.actions.accept, "Accepted", () =>
                    client.complete(task.id),
                  )
                }
              />
              <Action.Push
                title={COPY.actions.sendBack}
                icon={Icon.ArrowCounterClockwise}
                target={<SendBackForm task={task} onDone={onMutate} />}
              />
            </ActionPanel.Section>
          )}
          <ActionPanel.Section>
            <Action
              title={COPY.actions.complete}
              icon={Icon.CheckCircle}
              onAction={() =>
                runAction(COPY.actions.complete, "Completed", () =>
                  client.complete(task.id),
                )
              }
            />
            <Action
              title={COPY.actions.moveToToday}
              icon={Icon.Sun}
              shortcut={{
                macOS: { modifiers: ["cmd"], key: "t" },
                Windows: { modifiers: ["ctrl"], key: "t" },
              }}
              onAction={() =>
                runAction(COPY.actions.moveToToday, "Moved to Today", () =>
                  client.moveToToday(task.id),
                )
              }
            />
            <Action.PickDate
              title={COPY.actions.defer}
              icon={Icon.Calendar}
              type={Action.PickDate.Type.Date}
              shortcut={{
                macOS: { modifiers: ["cmd", "shift"], key: "d" },
                Windows: { modifiers: ["ctrl", "shift"], key: "d" },
              }}
              onChange={(date) => {
                if (!date) return;
                const until = formatIsoDate(date);
                void runAction(COPY.actions.defer, `Deferred to ${until}`, () =>
                  client.defer(task.id, until),
                );
              }}
            />
            <ActionPanel.Submenu
              title={COPY.actions.move}
              icon={Icon.Folder}
              shortcut={{
                macOS: { modifiers: ["cmd", "shift"], key: "m" },
                Windows: { modifiers: ["ctrl", "shift"], key: "m" },
              }}
            >
              {projects.map((project) => (
                <Action
                  key={`project-${project.id}`}
                  title={project.title}
                  icon={Icon.List}
                  onAction={() =>
                    runAction(
                      COPY.actions.move,
                      `Moved to ${project.title}`,
                      () =>
                        client.update(task.id, {
                          project: project.id,
                          area: null,
                        }),
                    )
                  }
                />
              ))}
              {areas.map((area) => (
                <Action
                  key={`area-${area.id}`}
                  title={
                    area.emoji ? `${area.emoji} ${area.title}` : area.title
                  }
                  icon={Icon.Tray}
                  onAction={() =>
                    runAction(COPY.actions.move, `Moved to ${area.title}`, () =>
                      client.update(task.id, { area: area.id, project: null }),
                    )
                  }
                />
              ))}
              <Action
                title={COPY.destinations.inbox}
                icon={Icon.Tray}
                onAction={() =>
                  runAction(COPY.actions.move, "Moved to Inbox", () =>
                    client.update(task.id, { project: null, area: null }),
                  )
                }
              />
            </ActionPanel.Submenu>
            <Action
              title={COPY.actions.star}
              icon={task.starred ? Icon.StarDisabled : Icon.Star}
              shortcut={{
                macOS: { modifiers: ["cmd", "shift"], key: "f" },
                Windows: { modifiers: ["ctrl", "shift"], key: "f" },
              }}
              onAction={() =>
                runAction(
                  COPY.actions.star,
                  task.starred ? "Unstarred" : "Starred",
                  () => client.update(task.id, { starred: !task.starred }),
                )
              }
            />
            {link && (
              <Action.OpenInBrowser
                title={COPY.actions.openInSeptena}
                icon={Icon.AppWindow}
                url={link}
                shortcut={Keyboard.Shortcut.Common.Open}
              />
            )}
            {link && (
              <Action.CopyToClipboard
                title={COPY.actions.copyLink}
                content={link}
                shortcut={Keyboard.Shortcut.Common.Copy}
              />
            )}
          </ActionPanel.Section>
        </ActionPanel>
      }
    />
  );
}
