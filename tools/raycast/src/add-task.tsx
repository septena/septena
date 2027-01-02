import {
  Action,
  ActionPanel,
  Form,
  getSelectedText,
  popToRoot,
  showToast,
  Toast,
  type LaunchProps,
} from "@raycast/api";
import { useEffect, useState } from "react";
import { useContainers } from "./hooks/useContainers";
import { getSeptenaClient, showServerError } from "./lib/client";
import { formatIsoDate } from "./lib/dates";
import { COPY } from "./lib/registry";

interface AddTaskArguments {
  title?: string;
}

type WhenChoice = "none" | "today" | "date";

export default function AddTaskCommand(
  props: LaunchProps<{ arguments: AddTaskArguments }>,
) {
  const initialArg = props.arguments.title?.trim() ?? "";
  const [title, setTitle] = useState(initialArg);
  const [notes, setNotes] = useState("");
  const [whenChoice, setWhenChoice] = useState<WhenChoice>("none");
  const [whenDate, setWhenDate] = useState<Date | null>(null);
  const [deadline, setDeadline] = useState<Date | null>(null);
  const [destination, setDestination] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { projects, areas, isLoading: containersLoading } = useContainers();

  useEffect(() => {
    if (initialArg) return;
    let active = true;
    getSelectedText()
      .then((selected) => {
        const text = selected.trim();
        if (active && text) {
          setTitle((prev) => (prev ? prev : text));
        }
      })
      .catch(() => {
        // Ignore when no text is selected or the active app does not expose it.
      });
    return () => {
      active = false;
    };
  }, [initialArg]);

  async function handleSubmit() {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      await showToast({
        style: Toast.Style.Failure,
        title: "Title is required",
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const client = getSeptenaClient();
      const [kind, containerId] = destination
        ? destination.split(":")
        : ["", ""];
      await client.create({
        title: trimmedTitle,
        origin: "user_request",
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        ...(whenChoice === "today" ? { today: true } : {}),
        ...(whenChoice === "date" && whenDate
          ? { scheduled: formatIsoDate(whenDate) }
          : {}),
        ...(deadline ? { deadline: formatIsoDate(deadline) } : {}),
        ...(kind === "project" && containerId ? { project: containerId } : {}),
        ...(kind === "area" && containerId ? { area: containerId } : {}),
      });
      await showToast({
        style: Toast.Style.Success,
        title: "Task created",
        message: trimmedTitle,
      });
      await popToRoot();
    } catch (error) {
      await showServerError("Could not create task", error);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Form
      isLoading={isSubmitting || containersLoading}
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title={COPY.actions.newTask}
            onSubmit={handleSubmit}
          />
        </ActionPanel>
      }
    >
      <Form.TextField
        id="title"
        title="Title"
        placeholder="What needs to be done?"
        value={title}
        onChange={setTitle}
        autoFocus
      />
      <Form.TextArea
        id="notes"
        title="Notes"
        placeholder="Optional notes"
        value={notes}
        onChange={setNotes}
      />
      <Form.Dropdown
        id="when"
        title="When"
        value={whenChoice}
        onChange={(value) => setWhenChoice(value as WhenChoice)}
      >
        <Form.Dropdown.Item value="none" title="None (Inbox / Anytime)" />
        <Form.Dropdown.Item value="today" title={COPY.destinations.today} />
        <Form.Dropdown.Item value="date" title="Specific Date" />
      </Form.Dropdown>
      {whenChoice === "date" && (
        <Form.DatePicker
          id="whenDate"
          title="Scheduled Date"
          type={Form.DatePicker.Type.Date}
          value={whenDate}
          onChange={setWhenDate}
        />
      )}
      <Form.DatePicker
        id="deadline"
        title="Deadline"
        type={Form.DatePicker.Type.Date}
        value={deadline}
        onChange={setDeadline}
      />
      <Form.Dropdown
        id="destination"
        title="Project or Area"
        value={destination}
        onChange={setDestination}
      >
        <Form.Dropdown.Item value="" title={COPY.destinations.inbox} />
        {projects.length > 0 && (
          <Form.Dropdown.Section title="Projects">
            {projects.map((project) => (
              <Form.Dropdown.Item
                key={project.id}
                value={`project:${project.id}`}
                title={project.title}
              />
            ))}
          </Form.Dropdown.Section>
        )}
        {areas.length > 0 && (
          <Form.Dropdown.Section title="Areas">
            {areas.map((area) => (
              <Form.Dropdown.Item
                key={area.id}
                value={`area:${area.id}`}
                title={area.emoji ? `${area.emoji} ${area.title}` : area.title}
              />
            ))}
          </Form.Dropdown.Section>
        )}
      </Form.Dropdown>
    </Form>
  );
}
