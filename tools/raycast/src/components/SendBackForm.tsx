import {
  Action,
  ActionPanel,
  Form,
  showToast,
  Toast,
  useNavigation,
} from "@raycast/api";
import type { TaskItem } from "@septena/client";
import { useState } from "react";
import { getSeptenaClient, showServerError } from "../lib/client";
import { COPY } from "../lib/registry";

interface SendBackFormProps {
  task: TaskItem;
  onDone: () => void | Promise<void>;
}

export function SendBackForm({ task, onDone }: SendBackFormProps) {
  const { pop } = useNavigation();
  const [note, setNote] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit() {
    const trimmed = note.trim();
    if (!trimmed) {
      await showToast({
        style: Toast.Style.Failure,
        title: "Write what needs to change",
      });
      return;
    }
    setIsSubmitting(true);
    try {
      const client = getSeptenaClient();
      await client.appendTurn(task.id, {
        role: "user",
        step: "confirm",
        note: trimmed,
      });
      await client.setEndState(task.id, "open", trimmed);
      await showToast({
        style: Toast.Style.Success,
        title: "Sent back",
        message: task.title,
      });
      await onDone();
      pop();
    } catch (error) {
      await showServerError("Could not send back", error);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Form
      isLoading={isSubmitting}
      navigationTitle={COPY.actions.sendBack}
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title={COPY.actions.sendBack}
            onSubmit={handleSubmit}
          />
        </ActionPanel>
      }
    >
      <Form.Description title="Task" text={task.title} />
      <Form.TextArea
        id="note"
        title="Note"
        placeholder="What should be changed or checked?"
        value={note}
        onChange={setNote}
        autoFocus
      />
    </Form>
  );
}
