import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { decideUrlSync, resolveDeepLinkHome, type UrlSyncFlags } from "../src/lib/historySync.ts";
import { buildWebUrl, parseWebRoute, taskPagePath, destinationPath } from "../src/lib/routes.ts";
import type { ActiveDestination } from "../src/lib/types";

// A stub of the app: the same decisions SeptenaApp makes, with a stub history
// and a snapshot that loads later. Only the React setters are replaced.
type Task = { id: string; status: string; project?: string | null; area?: string | null; deletedAt?: string | null };

function makeApp(startUrl: string, opts: { appOpen?: boolean } = {}) {
  const entries: string[] = [startUrl];
  let index = 0;
  const writes: Array<{ action: "push" | "replace"; url: string }> = [];
  const history = {
    pushState(url: string) {
      entries.splice(index + 1);
      entries.push(url);
      index++;
      writes.push({ action: "push", url });
    },
    replaceState(url: string) {
      entries[index] = url;
      writes.push({ action: "replace", url });
    },
  };
  const loc = () => {
    const [pathname, search = ""] = entries[index].split("?");
    return { pathname, search: search ? `?${search}` : "" };
  };

  let tasks: Task[] = [];
  const state = {
    destination: { kind: "smart", id: "today" } as ActiveDestination,
    logbookTab: "completed" as "completed" | "deleted",
    taskPageId: null as string | null,
    tagFilterId: null as string | null,
    appOpen: opts.appOpen ?? true,
    routeReady: false,
  };
  const flags: UrlSyncFlags = { applyingPopState: false, hasSyncedInitialUrl: false, initialRouteCanonicalize: false };
  let deepLinkTaskId: string | null = null;

  const apply = (parsed: ReturnType<typeof parseWebRoute>) => {
    if (parsed.destination) state.destination = parsed.destination;
    state.logbookTab = parsed.logbookTab;
    state.tagFilterId = parsed.tagFilterId;
    state.taskPageId = parsed.taskPageId;
    if (parsed.taskPageId && !parsed.destination) deepLinkTaskId = parsed.taskPageId;
  };
  const sync = () => {
    const l = loc();
    const d = decideUrlSync({
      routeReady: state.routeReady,
      systemPreview: false,
      appOpen: state.appOpen,
      search: l.search,
      joinShareOpen: false,
      pendingJoinToken: null,
      nextUrl: buildWebUrl({ ...state, settingsOpen: false, settingsTab: "general" as const, systemPreview: false }),
      currentUrl: `${l.pathname}${l.search}`,
      flags,
    });
    Object.assign(flags, d.flags);
    if (d.action === "replace") history.replaceState(d.url!);
    else if (d.action === "push") history.pushState(d.url!);
  };
  const resolveHome = () => {
    const r = resolveDeepLinkHome({
      deepLinkTaskId,
      taskPageId: state.taskPageId,
      task: tasks.find((t) => t.id === deepLinkTaskId),
      hasProject: () => true,
      hasArea: () => true,
    });
    if (r.kind !== "resolved") return;
    deepLinkTaskId = null;
    state.destination = r.destination;
    if (r.logbookTab) state.logbookTab = r.logbookTab;
  };

  return {
    state,
    entries,
    writes,
    mount() {
      const l = loc();
      const initial = parseWebRoute(l.pathname, l.search);
      flags.initialRouteCanonicalize = initial.canonicalize;
      apply(initial);
      state.routeReady = true;
      sync();
      resolveHome();
    },
    loadSnapshot(next: Task[]) {
      tasks = next;
      resolveHome();
      sync();
    },
    closeDrawer() {
      state.taskPageId = null;
      sync();
    },
    back() {
      index--;
      flags.applyingPopState = true;
      const l = loc();
      apply(parseWebRoute(l.pathname, l.search));
      resolveHome();
      sync();
    },
  };
}

describe("history sync (#830)", () => {
  it("cold task URL: no write before the snapshot, then the home list resolves", () => {
    const app = makeApp(taskPagePath("t1"));
    app.mount();
    assert.deepEqual(app.writes, []);
    assert.equal(app.state.taskPageId, "t1");
    assert.deepEqual(app.state.destination, { kind: "smart", id: "today" });

    app.loadSnapshot([{ id: "t1", status: "open", project: "p1" }]);
    assert.deepEqual(app.state.destination, { kind: "project", id: "p1" });
    assert.equal(app.state.taskPageId, "t1");
    assert.deepEqual(app.writes, []);
    assert.deepEqual(app.entries, [taskPagePath("t1")]);
  });

  it("closing the drawer pushes the home list path", () => {
    const app = makeApp(taskPagePath("t1"));
    app.mount();
    app.loadSnapshot([{ id: "t1", status: "open", project: "p1" }]);
    app.closeDrawer();
    assert.deepEqual(app.writes, [{ action: "push", url: destinationPath({ kind: "project", id: "p1" }) }]);
  });

  it("Back returns to the task URL and opens the drawer again", () => {
    const app = makeApp(taskPagePath("t1"));
    app.mount();
    app.loadSnapshot([{ id: "t1", status: "open", project: "p1" }]);
    app.closeDrawer();
    app.back();
    assert.equal(app.state.taskPageId, "t1");
    assert.equal(app.entries[app.entries.length - 2], taskPagePath("t1"));
    // The popstate follow-up does not write: the URL already matches.
    assert.equal(app.writes.length, 1);
  });

  it("a pending auth callback URL is not overwritten", () => {
    const app = makeApp("/?oidc_code=abc");
    app.mount();
    app.loadSnapshot([]);
    assert.deepEqual(app.writes, []);
    assert.equal(app.entries[0], "/?oidc_code=abc");
  });

  it("does not write while the app is not open", () => {
    const app = makeApp("/", { appOpen: false });
    app.mount();
    assert.deepEqual(app.writes, []);
  });
});
