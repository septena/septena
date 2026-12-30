import actionsDoc from "../../../../registry/actions.json";
import destinationsDoc from "../../../../registry/destinations.json";

const actions = actionsDoc.actions as Record<
  string,
  { title?: string; activeTitle?: string }
>;
const destinations = destinationsDoc.destinations as Array<{
  id: string;
  title: string;
}>;

function actionTitle(id: string, fallback: string): string {
  return actions[id]?.title ?? fallback;
}

function destinationTitle(id: string, fallback: string): string {
  return destinations.find((d) => d.id === id)?.title ?? fallback;
}

export const COPY = {
  actions: {
    complete: actionTitle("task.toggleComplete", "Mark as Complete"),
    moveToToday: "Move to Today",
    defer: "Defer",
    move: actionTitle("task.move", "Move…"),
    star: actionTitle("task.toggleStar", "Toggle Star"),
    openInSeptena: "Open in Septena",
    copyLink: actionTitle("task.reference.copyLink", "Copy Link"),
    accept: actionTitle("task.acceptReview", "Accept"),
    sendBack: actionTitle("task.sendBackReview", "Send Back…"),
    newTask: actionTitle("app.newTask", "New Task"),
  },
  destinations: {
    inbox: destinationTitle("inbox", "Inbox"),
    today: destinationTitle("today", "Today"),
    upcoming: destinationTitle("upcoming", "Upcoming"),
    review: destinationTitle("review", "Review"),
  },
} as const;
