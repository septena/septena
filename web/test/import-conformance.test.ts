import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ensureCoreReady } from "../src/lib/core/index.ts";
import {
  DEFAULT_IMPORT_OPTIONS,
  IMPORT_BUNDLE_FORMAT,
  IMPORT_BUNDLE_VERSION,
  ImportError,
  MemoryImportLedger,
  TODOIST_SYNC_URL,
  TodoistImportError,
  applyImportFill,
  applyImportPlan,
  buildTodoistBundle,
  decideImportFill,
  emptyImportExisting,
  fetchTodoistBundle,
  lineageKeyString,
  parseTodoistRepeat,
  planImport,
  previewImportFill,
  readImportExisting,
  undoImportBatch,
  validateImportBundle,
  type ImportBundle,
  type ImportEntity,
  type ImportExisting,
  type ImportJSON,
  type ImportLedgerBatch,
  type ImportOptions,
} from "../src/lib/import/index.ts";
import { WebSyncEngine } from "../src/lib/sync/engine.ts";
import type { SeptenaApiClient } from "../src/lib/api/client.ts";
import { coalesceOutboxOp, type LocalMutation, type LocalStore } from "../src/lib/store/db.ts";
import type { OutboxOp, StoreSnapshot } from "../src/lib/types.ts";

function readConformance<T>(filename: string): T {
  const fullPath = path.resolve(process.cwd(), `../registry/conformance/${filename}`);
  return JSON.parse(fs.readFileSync(fullPath, "utf8")) as T;
}

// Minimal Draft 2020-12 validator covering the subset used by `import-bundle.schema.json`.
interface JsonSchema {
  $schema?: string;
  $ref?: string;
  $defs?: Record<string, JsonSchema>;
  oneOf?: JsonSchema[];
  type?: string | string[];
  const?: unknown;
  enum?: unknown[];
  minLength?: number;
  pattern?: string;
  minimum?: number;
  maximum?: number;
  items?: JsonSchema;
  required?: string[];
  properties?: Record<string, JsonSchema>;
  additionalProperties?: boolean;
}

function matchesSchemaType(value: unknown, type: string): boolean {
  switch (type) {
    case "null":
      return value === null;
    case "string":
      return typeof value === "string";
    case "boolean":
      return typeof value === "boolean";
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "array":
      return Array.isArray(value);
    case "object":
      return value !== null && typeof value === "object" && !Array.isArray(value);
    default:
      return false;
  }
}

function validateAgainstSchema(
  value: unknown,
  schema: JsonSchema,
  rootDefs: Record<string, JsonSchema>,
  loc: string,
): void {
  if (schema.$ref && schema.$ref.startsWith("#/$defs/")) {
    const defName = schema.$ref.slice("#/$defs/".length);
    const target = rootDefs[defName];
    assert.ok(target, `${loc}: unresolved $ref ${schema.$ref}`);
    validateAgainstSchema(value, target, rootDefs, loc);
    return;
  }
  if (schema.oneOf) {
    let matches = 0;
    for (const sub of schema.oneOf) {
      try {
        validateAgainstSchema(value, sub, rootDefs, loc);
        matches += 1;
      } catch {
        // Not a match.
      }
    }
    assert.equal(matches, 1, `${loc}: expected exactly 1 oneOf match, got ${matches}`);
    return;
  }

  if (schema.type !== undefined) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    assert.ok(
      allowed.some((t) => matchesSchemaType(value, t)),
      `${loc}: value ${JSON.stringify(value)} does not match type ${JSON.stringify(allowed)}`,
    );
  }
  if (value === null) return;

  if (schema.const !== undefined) {
    assert.deepEqual(value, schema.const, `${loc}: expected const ${JSON.stringify(schema.const)}`);
  }
  if (schema.enum !== undefined) {
    assert.ok(
      schema.enum.some((e) => Object.is(e, value)),
      `${loc}: value ${JSON.stringify(value)} not in enum ${JSON.stringify(schema.enum)}`,
    );
  }
  if (typeof value === "string") {
    if (schema.minLength !== undefined) {
      assert.ok(value.length >= schema.minLength, `${loc}: string shorter than ${schema.minLength}`);
    }
    if (schema.pattern !== undefined) {
      assert.match(value, new RegExp(schema.pattern), `${loc}: '${value}' does not match ${schema.pattern}`);
    }
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined) {
      assert.ok(value >= schema.minimum, `${loc}: ${value} < minimum ${schema.minimum}`);
    }
    if (schema.maximum !== undefined) {
      assert.ok(value <= schema.maximum, `${loc}: ${value} > maximum ${schema.maximum}`);
    }
  }
  if (Array.isArray(value) && schema.items) {
    value.forEach((item, i) => validateAgainstSchema(item, schema.items!, rootDefs, `${loc}[${i}]`));
  }
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    if (schema.required) {
      for (const reqKey of schema.required) {
        assert.ok(reqKey in obj, `${loc}: missing required property '${reqKey}'`);
      }
    }
    const props = schema.properties ?? {};
    const allowExtra = schema.additionalProperties ?? true;
    for (const [k, v] of Object.entries(obj)) {
      if (props[k]) {
        validateAgainstSchema(v, props[k], rootDefs, `${loc}.${k}`);
      } else if (!allowExtra) {
        assert.fail(`${loc}: unexpected property '${k}'`);
      }
    }
  }
}

/** In-memory LocalStore fake for testing WebSyncEngine + ImportApplier end-to-end in Node. */
function makeMemoryEngine() {
  let snapshot: StoreSnapshot = {
    tasks: [],
    areas: [],
    projects: [],
    checklistItems: [],
    tags: [],
    taskRefs: [],
    convos: [],
    turns: [],
    attachments: [],
    doSessions: [],
    settings: {},
    statDays: [],
    levelOffers: [],
    agentRuns: [],
    outbox: [],
    cursor: 0,
    userId: "u-test",
    lastSyncedAt: null,
  };
  let commitCalls = 0;

  const store = {
    async loadSnapshot(): Promise<StoreSnapshot> {
      return structuredClone(snapshot);
    },
    async commitLocalAndQueue(mutations: LocalMutation[], ops: OutboxOp[]): Promise<void> {
      commitCalls += 1;
      for (const m of mutations) {
        const listKey =
          m.entity === "task"
            ? "tasks"
            : m.entity === "area"
              ? "areas"
              : m.entity === "project"
                ? "projects"
                : m.entity === "checklistItem"
                  ? "checklistItems"
                  : m.entity === "tag"
                    ? "tags"
                    : m.entity === "taskRef"
                      ? "taskRefs"
                      : null;
        if (!listKey) continue;
        const rows = snapshot[listKey] as Array<{ id: string }>;
        const idx = rows.findIndex((r) => r.id === m.id);
        if (m.action === "delete") {
          if (idx !== -1) rows.splice(idx, 1);
        } else if (m.row) {
          const copy = structuredClone(m.row) as { id: string };
          if (idx !== -1) rows[idx] = copy;
          else rows.push(copy);
        }
      }
      for (const op of ops) {
        snapshot.outbox = coalesceOutboxOp(snapshot.outbox, op);
      }
    },
  };

  const api = {
    async push() {
      return { appliedThrough: 0, results: [] };
    },
    async pull() {
      return { changes: [], nextSince: 0, hasMore: false };
    },
  };

  const engine = new WebSyncEngine(api as unknown as SeptenaApiClient, store as unknown as LocalStore);
  // Prevent background sync network attempts in unit tests.
  engine.stop();
  return {
    engine,
    getSnapshot: () => engine.getState().snapshot,
    getCommitCalls: () => commitCalls,
    resetCommitCalls: () => {
      commitCalls = 0;
    },
    setSnapshot: async (mutator: (s: StoreSnapshot) => void) => {
      mutator(snapshot);
      await engine.loadFromDisk();
    },
  };
}

describe("import-bundle.schema.json conformance", () => {
  it("validates schema structure and every bundle in import-planner.json and import-todoist.json", () => {
    const schema = readConformance<JsonSchema>("import-bundle.schema.json");
    assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
    assert.equal(schema.type, "object");
    assert.deepEqual(
      new Set(schema.required),
      new Set(["format", "version", "source", "areas", "projects", "headings", "tasks", "unsupported"]),
    );

    const defs = schema.$defs ?? {};
    for (const expectedDef of [
      "ImportBundleSource",
      "ImportArea",
      "ImportProject",
      "ImportHeading",
      "ImportTask",
      "ImportChecklistItem",
      "ImportTaskRef",
      "TaskRefSnapshot",
      "ImportReminder",
      "ImportRecurrence",
      "RecurrenceOrdinalWeekday",
      "ImportUnsupported",
      "ImportOriginal",
    ]) {
      assert.ok(defs[expectedDef], `missing $defs.${expectedDef}`);
    }

    const planner = readConformance<{ cases: Array<{ name: string; bundle: unknown }> }>("import-planner.json");
    assert.ok(planner.cases.length > 0);
    for (const c of planner.cases) {
      validateAgainstSchema(c.bundle, schema, defs, `planner[${c.name}].bundle`);
    }

    const todoist = readConformance<{ bundles: Array<{ name: string; expected: unknown }> }>("import-todoist.json");
    assert.ok(todoist.bundles.length > 0);
    for (const c of todoist.bundles) {
      validateAgainstSchema(c.expected, schema, defs, `todoist[${c.name}].expected`);
    }
  });
});

describe("import-planner.json conformance", () => {
  interface PlannerFixture {
    idPrefix: string;
    cases: Array<{
      name: string;
      bundle: ImportBundle;
      existing: {
        areas: Array<{ id: string; title: string }>;
        projects: Array<{ id: string; title: string; area: string | null }>;
        liveTaskIDs: string[];
        liveAreaIDs: string[];
        liveProjectIDs: string[];
        lineage: Array<{
          app: string;
          account: string | null;
          entity: ImportEntity;
          sourceId: string;
          septenaID: string;
        }>;
      };
      options: ImportOptions;
      expected: {
        areas: unknown[];
        projects: unknown[];
        headings: unknown[];
        tasks: unknown[];
        report: unknown;
      };
    }>;
    errors: Array<{
      name: string;
      bundle: ImportBundle;
      expected: { error: string; entity?: string; version?: number };
    }>;
    fill: Array<{
      name: string;
      input: {
        source: { checklistCount: number; tagCount: number; starred: boolean };
        current: { hasChecklist: boolean; hasTags: boolean; starred: boolean } | null;
        alreadyWritten: string[];
      };
      expected: { checklist: boolean; tags: boolean; star: boolean };
    }>;
  }

  it("matches every planner golden case (cases)", async () => {
    await ensureCoreReady();
    const fixture = readConformance<PlannerFixture>("import-planner.json");
    assert.ok(fixture.cases.length > 0);

    for (const c of fixture.cases) {
      const lineage = new Map<string, string>();
      for (const entry of c.existing.lineage) {
        lineage.set(
          lineageKeyString({
            app: entry.app,
            account: entry.account ?? null,
            entity: entry.entity,
            sourceId: entry.sourceId,
          }),
          entry.septenaID,
        );
      }
      const existing: ImportExisting = {
        areas: c.existing.areas,
        projects: c.existing.projects,
        liveTaskIDs: new Set(c.existing.liveTaskIDs),
        liveAreaIDs: new Set(c.existing.liveAreaIDs),
        liveProjectIDs: new Set(c.existing.liveProjectIDs),
        lineage,
      };
      let seq = 0;
      const plan = planImport(c.bundle, existing, c.options, {
        batchID: "test-batch",
        idGenerator: () => {
          seq += 1;
          return `${fixture.idPrefix}${seq}`;
        },
      });

      assert.deepEqual(plan.areas, c.expected.areas, `areas mismatch in: ${c.name}`);
      assert.deepEqual(plan.projects, c.expected.projects, `projects mismatch in: ${c.name}`);
      assert.deepEqual(plan.headings, c.expected.headings, `headings mismatch in: ${c.name}`);
      assert.deepEqual(plan.tasks, c.expected.tasks, `tasks mismatch in: ${c.name}`);
      assert.deepEqual(plan.report, c.expected.report, `report mismatch in: ${c.name}`);
    }
  });

  it("matches every planner error case (errors)", async () => {
    await ensureCoreReady();
    const fixture = readConformance<PlannerFixture>("import-planner.json");
    assert.ok(fixture.errors.length > 0);

    for (const c of fixture.errors) {
      assert.throws(
        () => planImport(c.bundle, emptyImportExisting(), DEFAULT_IMPORT_OPTIONS),
        (err: unknown) => {
          assert.ok(err instanceof ImportError, `expected ImportError in: ${c.name}`);
          assert.equal(err.code, c.expected.error, `error code mismatch in: ${c.name}`);
          if (c.expected.version !== undefined) {
            assert.equal(err.version, c.expected.version, `version mismatch in: ${c.name}`);
          }
          if (c.expected.entity !== undefined) {
            assert.equal(err.entity, c.expected.entity, `entity mismatch in: ${c.name}`);
          }
          return true;
        },
        `expected throw in: ${c.name}`,
      );
    }
  });

  it("matches every fill decision case (fill)", () => {
    const fixture = readConformance<PlannerFixture>("import-planner.json");
    assert.ok(fixture.fill.length > 0);

    for (const c of fixture.fill) {
      const actual = decideImportFill(
        c.input.source,
        c.input.current,
        new Set(c.input.alreadyWritten),
      );
      assert.deepEqual(actual, c.expected, `fill mismatch in: ${c.name}`);
    }
  });
});

describe("import-todoist.json conformance", () => {
  interface TodoistFixture {
    repeats: Array<{
      name: string;
      input: string;
      expected: {
        unit: string;
        interval: number;
        afterCompletion: boolean;
        weekdays: number[] | null;
        monthDay: number | null;
        ordinal: number | null;
        ordinalWeekday: number | null;
      } | null;
    }>;
    bundles: Array<{
      name: string;
      now: string;
      payload: Record<string, ImportJSON>;
      expected: ImportBundle;
    }>;
  }

  it("matches every Todoist repeat parser golden case (repeats)", () => {
    const fixture = readConformance<TodoistFixture>("import-todoist.json");
    assert.ok(fixture.repeats.length > 0);

    for (const c of fixture.repeats) {
      const actual = parseTodoistRepeat(c.input);
      assert.deepEqual(actual, c.expected, `repeat mismatch for '${c.input}' (${c.name})`);
    }
  });

  it("matches every Todoist bundle golden case (bundles) and conforms to bundle schema", () => {
    const fixture = readConformance<TodoistFixture>("import-todoist.json");
    const schema = readConformance<JsonSchema>("import-bundle.schema.json");
    assert.ok(fixture.bundles.length > 0);

    for (const c of fixture.bundles) {
      const actual = buildTodoistBundle(c.payload, c.now);
      validateImportBundle(actual);
      validateAgainstSchema(actual, schema, schema.$defs ?? {}, `actual[${c.name}]`);
      assert.deepEqual(actual, c.expected, `bundle mismatch in: ${c.name}`);

      // Round-trip stability through JSON.
      const roundTripped = JSON.parse(JSON.stringify(actual)) as ImportBundle;
      assert.deepEqual(roundTripped, c.expected, `round-trip mismatch in: ${c.name}`);
    }
  });
});

describe("Todoist HTTP adapter (fetchTodoistBundle)", () => {
  it("POSTs directly to Todoist Sync v1 with Bearer token and read-only resource types", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return new Response(
        JSON.stringify({
          user: { email: "alex@example.com" },
          projects: [{ id: "p1", name: "Work", child_order: 1 }],
          sections: [],
          items: [{ id: "t1", project_id: "p1", content: "Ship it", child_order: 1 }],
          notes: [],
          reminders: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const bundle = await fetchTodoistBundle("  secret-token-123  ", fakeFetch);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, TODOIST_SYNC_URL);
    assert.equal(calls[0].init?.method, "POST");
    const headers = calls[0].init?.headers as Record<string, string>;
    assert.equal(headers.Authorization, "Bearer secret-token-123");
    assert.equal(headers["Content-Type"], "application/x-www-form-urlencoded");
    const params = new URLSearchParams(String(calls[0].init?.body));
    assert.equal(params.get("sync_token"), "*");
    assert.deepEqual(JSON.parse(params.get("resource_types") ?? "[]"), [
      "user",
      "projects",
      "sections",
      "items",
      "notes",
      "reminders",
    ]);
    assert.equal(bundle.format, IMPORT_BUNDLE_FORMAT);
    assert.equal(bundle.version, IMPORT_BUNDLE_VERSION);
    assert.equal(bundle.source.account, "alex@example.com");
    assert.equal(bundle.tasks.length, 1);
  });

  it("maps empty token, 401/403, 429, 500, and network failures to typed TodoistImportError codes", async () => {
    await assert.rejects(
      () => fetchTodoistBundle("   "),
      (err: unknown) => err instanceof TodoistImportError && err.code === "missingToken",
    );

    for (const [status, code] of [
      [401, "tokenRefused"],
      [403, "tokenRefused"],
      [429, "rateLimited"],
      [500, "http"],
    ] as const) {
      const fakeFetch = (async () => new Response("err", { status })) as typeof fetch;
      await assert.rejects(
        () => fetchTodoistBundle("tok", fakeFetch),
        (err: unknown) => err instanceof TodoistImportError && err.code === code,
      );
    }

    const netFail = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    await assert.rejects(
      () => fetchTodoistBundle("tok", netFail),
      (err: unknown) => err instanceof TodoistImportError && err.code === "network",
    );
  });
});

describe("ImportApplier, ImportLedger, idempotency, undo, and fill-in", () => {
  it("applies a Todoist bundle in one engine batch, skips on second run, and undoes cleanly while keeping edited/non-empty rows", async () => {
    await ensureCoreReady();
    const harness = makeMemoryEngine();
    const ledger = new MemoryImportLedger();

    // Pre-existing area "Personal" to test merge + never-deleted-on-undo.
    await harness.setSnapshot((s) => {
      s.areas.push({ id: "existing-personal", title: "Personal", position: 1 });
    });

    const bundle = buildTodoistBundle(
      {
        user: { email: "alex@example.com" },
        projects: [
          { id: "p-work", name: "Work", child_order: 1 },
          { id: "p-launch", name: "Launch", parent_id: "p-work", child_order: 1 },
          { id: "p-personal", name: "Personal", child_order: 2 },
          { id: "p-home", name: "Home", parent_id: "p-personal", child_order: 1 },
        ],
        sections: [{ id: "s-1", name: "Prep", project_id: "p-launch", section_order: 1 }],
        items: [
          {
            id: "i-1",
            project_id: "p-launch",
            section_id: "s-1",
            content: "Write announcement",
            description: "Draft the blog post",
            labels: ["marketing", "q1"],
            priority: 4,
            due: { date: "2026-12-10T09:00:00", is_recurring: true, string: "every week" },
            deadline: { date: "2026-12-15" },
            child_order: 1,
          },
          {
            id: "i-2",
            project_id: "p-home",
            content: "Buy paint",
            child_order: 2,
          },
        ],
        notes: [],
        reminders: [],
      },
      "2026-12-01T10:00:00Z",
    );

    const existing1 = await readImportExisting(harness.getSnapshot(), ledger);
    const plan1 = planImport(bundle, existing1, DEFAULT_IMPORT_OPTIONS);
    assert.equal(plan1.report.counts.area.create, 1); // Work
    assert.equal(plan1.report.counts.area.merge, 1); // Personal
    assert.equal(plan1.report.counts.project.create, 2); // Launch, Home
    assert.equal(plan1.report.counts.heading.create, 1); // Prep
    assert.equal(plan1.report.counts.task.create, 2);

    harness.resetCommitCalls();
    const batch = await applyImportPlan(plan1, harness.engine, ledger);
    assert.equal(batch.state, "applied");
    // All writes committed as ONE atomic engine batch!
    assert.equal(harness.getCommitCalls(), 1);

    const snapAfterApply = harness.getSnapshot();
    assert.equal(snapAfterApply.areas.length, 2);
    assert.equal(snapAfterApply.projects.length, 2);
    assert.equal(snapAfterApply.tags.length, 2);
    const headings = snapAfterApply.tasks.filter((t) => t.kind === "heading" && !t.deletedAt);
    const realTasks = snapAfterApply.tasks.filter((t) => t.kind !== "heading" && !t.deletedAt);
    assert.equal(headings.length, 1);
    assert.equal(realTasks.length, 2);

    const announcement = realTasks.find((t) => t.title === "Write announcement")!;
    assert.equal(announcement.source, "import:todoist");
    assert.equal(announcement.addedVia, "import");
    assert.equal(announcement.starred, true);
    assert.equal(announcement.scheduled, "2026-12-10");
    assert.equal(announcement.deadline, "2026-12-15");
    assert.equal(announcement.reminderAt, "2026-12-10T09:00");
    assert.equal(announcement.reminderMode, "floating");
    assert.equal(announcement.recurrenceUnit, "week");
    assert.equal(announcement.recurrenceInterval, 1);
    assert.equal(announcement.heading, headings[0].id);
    assert.equal(announcement.tags?.length, 2);
    assert.equal(
      snapAfterApply.taskRefs.filter((r) => r.taskId === announcement.id && r.role === "from").length,
      1,
    );

    // Second run with the same bundle: everything skipped as alreadyImported.
    const existing2 = await readImportExisting(harness.getSnapshot(), ledger);
    const plan2 = planImport(bundle, existing2, DEFAULT_IMPORT_OPTIONS);
    assert.equal(plan2.areas.length, 0);
    assert.equal(plan2.projects.length, 0);
    assert.equal(plan2.headings.length, 0);
    assert.equal(plan2.tasks.length, 0);
    assert.equal(plan2.report.counts.task.alreadyImported, 2);

    // User edits "Buy paint" and adds their own task to "Launch" project.
    const launchProject = snapAfterApply.projects.find((p) => p.title === "Launch")!;
    await harness.setSnapshot((s) => {
      const paint = s.tasks.find((t) => t.title === "Buy paint")!;
      paint.title = "Buy matte white paint";
      s.tasks.push({
        id: "user-task-1",
        title: "User's own task in Launch",
        status: "open",
        project: launchProject.id,
      });
    });

    // Undo the batch in one atomic commit.
    harness.resetCommitCalls();
    const undoRes = await undoImportBatch(batch.id, harness.engine, ledger);
    assert.equal(harness.getCommitCalls(), 1);
    // Deleted: Write announcement (task), Prep (heading), Home (project) = 3.
    // Kept edited: Buy matte white paint (task) = 1.
    // Kept non-empty: Launch (project holds user-task-1) + Work (area holds kept Launch) = 2.
    // Merged "Personal" area is never touched!
    assert.equal(undoRes.deleted, 3);
    assert.equal(undoRes.keptEdited, 1);
    assert.equal(undoRes.keptNonEmpty, 2);

    const snapAfterUndo = harness.getSnapshot();
    assert.ok(snapAfterUndo.areas.some((a) => a.id === "existing-personal"));
    assert.ok(snapAfterUndo.areas.some((a) => a.title === "Work"));
    assert.ok(snapAfterUndo.projects.some((p) => p.id === launchProject.id));
    assert.ok(!snapAfterUndo.projects.some((p) => p.title === "Home"));
    assert.ok(snapAfterUndo.tasks.find((t) => t.id === announcement.id)?.deletedAt);
    assert.ok(!snapAfterUndo.tasks.find((t) => t.title === "Buy matte white paint")?.deletedAt);

    // Batch is marked undone; second undo is a no-op.
    const reloaded = await ledger.load(batch.id);
    assert.equal(reloaded?.state, "undone");
    const secondUndo = await undoImportBatch(batch.id, harness.engine, ledger);
    assert.deepEqual(secondUndo, { deleted: 0, keptEdited: 0, keptNonEmpty: 0 });
  });

  it("marks batch partial on commit error and supports Fill in on older preserved batches", async () => {
    await ensureCoreReady();
    const harness = makeMemoryEngine();
    const ledger = new MemoryImportLedger();

    const bundle: ImportBundle = {
      format: IMPORT_BUNDLE_FORMAT,
      version: IMPORT_BUNDLE_VERSION,
      source: { app: "todoist", adapter: "todoist-api-v1@1", account: "a@b.com", exportedAt: "2026-12-01T10:00:00Z" },
      areas: [],
      projects: [],
      headings: [],
      tasks: [
        {
          sourceId: "t-fill",
          title: "Fill me",
          status: "open",
          trashed: false,
          today: false,
          checklist: [{ title: "Step 1", done: true }],
          tags: ["work"],
          starred: true,
        },
      ],
      unsupported: [],
    };

    // Simulate commit failure -> batch saved as partial.
    const plan = planImport(bundle, emptyImportExisting(), DEFAULT_IMPORT_OPTIONS);
    const failingEngine = {
      getState: () => harness.engine.getState(),
      async commitImportBatch() {
        throw new Error("disk full");
      },
    };
    await assert.rejects(() => applyImportPlan(plan, failingEngine, ledger), /disk full/);
    const partialBatch = await ledger.load(plan.batchID);
    assert.equal(partialBatch?.state, "partial");
    assert.equal(partialBatch?.lastError, "disk full");

    // Simulate an older batch where checklist/tags/starred were preserved, not mapped.
    await harness.setSnapshot((s) => {
      s.tasks.push({ id: "t-old-1", title: "Fill me", status: "open", starred: false });
    });
    const oldBatch: ImportLedgerBatch = {
      id: "old-batch",
      source: bundle.source,
      options: DEFAULT_IMPORT_OPTIONS,
      state: "applied",
      startedAt: "2026-11-01T10:00:00Z",
      report: {
        counts: {
          area: { inSource: 0, create: 0, merge: 0, alreadyImported: 0, filtered: 0 },
          project: { inSource: 0, create: 0, merge: 0, alreadyImported: 0, filtered: 0 },
          heading: { inSource: 0, create: 0, merge: 0, alreadyImported: 0, filtered: 0 },
          task: { inSource: 1, create: 1, merge: 0, alreadyImported: 0, filtered: 0 },
        },
        fields: [
          { field: "checklist", disposition: "preserved", count: 1, note: null },
          { field: "tags", disposition: "preserved", count: 1, note: null },
          { field: "starred", disposition: "preserved", count: 1, note: null },
        ],
        danglingReferences: 0,
        adapterUnsupported: [],
      },
      items: [{ entity: "task", sourceId: "t-fill", septenaID: "t-old-1", action: "create", fingerprint: null }],
      bundle,
    };
    await ledger.save(oldBatch);

    const preview = previewImportFill(oldBatch, harness.getSnapshot());
    assert.equal(preview.checklists, 1);
    assert.equal(preview.tags, 1);
    assert.equal(preview.stars, 1);

    const fillRes = await applyImportFill("old-batch", harness.engine, ledger);
    assert.equal(fillRes.checklists, 1);
    assert.equal(fillRes.tags, 1);
    assert.equal(fillRes.stars, 1);

    const snap = harness.getSnapshot();
    const filled = snap.tasks.find((t) => t.id === "t-old-1")!;
    assert.equal(filled.starred, true);
    assert.equal(filled.tags?.length, 1);
    assert.equal(snap.checklistItems.filter((c) => c.taskId === "t-old-1").length, 1);
  });
});
