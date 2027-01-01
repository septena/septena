"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, ExternalLink, RotateCcw } from "lucide-react";
import {
  IMPORT_SOURCES,
  SETTINGS_REGISTRY,
  SURFACES_CATALOG,
  registryText,
} from "@/lib/generated/registries";
import {
  DEFAULT_IMPORT_OPTIONS,
  IMPORT_ENTITIES,
  ImportError,
  LocalStoreImportLedger,
  TODOIST_COVERAGE,
  TODOIST_SOURCE_ID,
  TODOIST_TOKEN_SETTINGS_URL,
  TodoistImportError,
  applyImportPlan,
  fetchTodoistBundle,
  planHasWork,
  planImport,
  readImportExisting,
  undoImportBatch,
  type ImportBundle,
  type ImportEntity,
  type ImportEntityCounts,
  type ImportExisting,
  type ImportFieldDisposition,
  type ImportLedgerBatch,
  type ImportOptions,
  type ImportPlan,
  type ImportUndoResult,
} from "@/lib/import";
import { ensureCoreReady } from "@/lib/core";
import type { WebSyncEngine } from "@/lib/sync/engine";
import type { StoreSnapshot } from "@/lib/types";
import { ToggleRow } from "./ToggleRow";

interface ImportSourcesPanelProps {
  engine: WebSyncEngine;
  snapshot: StoreSnapshot;
  lang: string;
}

function copyFor(id: string, lang: string, replacements?: Record<string, string>): string {
  const list = SETTINGS_REGISTRY.copy.import_sources as ReadonlyArray<{ id: string; label: string }>;
  const raw = list.find((e) => e.id === id)?.label ?? id;
  let text = registryText(raw, lang);
  if (replacements) {
    for (const [k, v] of Object.entries(replacements)) {
      text = text.replace(`{${k}}`, v);
    }
  }
  return text;
}

function entityLabel(entity: ImportEntity, lang: string): string {
  switch (entity) {
    case "area":
      return copyFor("entityArea", lang);
    case "project":
      return copyFor("entityProject", lang);
    case "heading":
      return copyFor("entityHeading", lang);
    case "task":
      return copyFor("entityTask", lang);
  }
}

function countsLine(c: ImportEntityCounts, lang: string): string {
  const parts: string[] = [];
  if (c.create > 0) parts.push(copyFor("countNew", lang, { count: String(c.create) }));
  if (c.merge > 0) parts.push(copyFor("countMatched", lang, { count: String(c.merge) }));
  if (c.alreadyImported > 0) {
    parts.push(copyFor("countAlreadyImported", lang, { count: String(c.alreadyImported) }));
  }
  if (c.filtered > 0) parts.push(copyFor("countFiltered", lang, { count: String(c.filtered) }));
  return parts.length === 0 ? copyFor("nothingToAdd", lang) : parts.join(", ");
}

function dispositionLabel(d: ImportFieldDisposition, lang: string): string {
  switch (d) {
    case "mapped":
      return copyFor("dispositionMapped", lang);
    case "transformed":
      return copyFor("dispositionTransformed", lang);
    case "preserved":
      return copyFor("dispositionPreserved", lang);
    case "unsupported":
      return copyFor("dispositionUnsupported", lang);
  }
}

function fieldLabel(field: string, lang: string): string {
  switch (field) {
    case "checklist":
      return copyFor("fieldChecklist", lang);
    case "tags":
      return copyFor("fieldTags", lang);
    case "starred":
      return copyFor("fieldStarred", lang);
    case "sourceURL":
    case "refs":
      return copyFor("fieldLinks", lang);
    case "completedAt":
      return copyFor("fieldCompletedAt", lang);
    case "reminder":
      return copyFor("fieldReminder", lang);
    case "recurrence":
      return copyFor("fieldRecurrence", lang);
    case "completedTasks":
      return copyFor("fieldCompletedTasks", lang);
    case "duration":
      return copyFor("fieldDuration", lang);
    case "assignee":
      return copyFor("fieldAssignee", lang);
    case "inboxSections":
      return copyFor("fieldInboxSections", lang);
    default:
      return field;
  }
}

function formatError(err: unknown, lang: string): string {
  if (err instanceof TodoistImportError) {
    switch (err.code) {
      case "missingToken":
        return copyFor("errorMissingToken", lang);
      case "tokenRefused":
        return copyFor("errorTokenRefused", lang);
      case "rateLimited":
        return copyFor("errorRateLimited", lang);
      case "http":
        return copyFor("errorHttp", lang, { status: String(err.status ?? 0) });
      case "network":
        return copyFor("errorGeneric", lang);
    }
  }
  if (err instanceof ImportError) {
    if (err.code === "emptySource") return copyFor("errorEmptySource", lang);
    return copyFor("errorGeneric", lang);
  }
  return copyFor("errorGeneric", lang);
}

function batchCountsLine(batch: ImportLedgerBatch, lang: string): string {
  const tasks = batch.items.filter((i) => i.entity === "task" && i.action === "create").length;
  const containers = batch.items.filter(
    (i) => (i.entity === "area" || i.entity === "project") && i.action === "create",
  ).length;
  return copyFor("batchSummary", lang, {
    tasks: String(tasks),
    containers: String(containers),
  });
}

function batchStateLine(
  batch: ImportLedgerBatch,
  undoResult: ImportUndoResult | undefined,
  lang: string,
): string | null {
  if (batch.state === "applying" || batch.state === "partial") {
    return copyFor("importStoppedFooter", lang);
  }
  if (batch.state === "undone") {
    if (undoResult) {
      const kept = undoResult.keptEdited + undoResult.keptNonEmpty;
      return kept > 0
        ? copyFor("undoDoneKept", lang, {
            deleted: String(undoResult.deleted),
            kept: String(kept),
          })
        : copyFor("undoDone", lang, { deleted: String(undoResult.deleted) });
    }
    const kept = batch.keptOnUndo?.length ?? 0;
    return kept > 0
      ? copyFor("undoSummaryKept", lang, { kept: String(kept) })
      : copyFor("undoSummary", lang);
  }
  return null;
}

export function ImportSourcesPanel({ engine, snapshot, lang }: ImportSourcesPanelProps) {
  const ledger = useMemo(() => new LocalStoreImportLedger(engine.store), [engine.store]);
  const todoistSource = useMemo(
    () => IMPORT_SOURCES.find((s) => s.id === TODOIST_SOURCE_ID),
    [],
  );
  const sourceName = todoistSource?.name ?? TODOIST_SOURCE_ID;
  const sourceDetail =
    todoistSource && "detail" in todoistSource && typeof todoistSource.detail === "string"
      ? registryText(todoistSource.detail, lang)
      : null;

  // Token stays strictly in component state and is cleared right after the read.
  const [token, setToken] = useState("");
  const [reading, setReading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [bundle, setBundle] = useState<ImportBundle | null>(null);
  const [existing, setExisting] = useState<ImportExisting | null>(null);
  const [options, setOptions] = useState<ImportOptions>(DEFAULT_IMPORT_OPTIONS);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [resultBatch, setResultBatch] = useState<ImportLedgerBatch | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [batches, setBatches] = useState<ImportLedgerBatch[]>([]);
  const [confirmUndoId, setConfirmUndoId] = useState<string | null>(null);
  const [undoingId, setUndoingId] = useState<string | null>(null);
  const [undoResults, setUndoResults] = useState<Record<string, ImportUndoResult>>({});
  const [undoError, setUndoError] = useState<string | null>(null);

  const reloadBatches = useCallback(async () => {
    try {
      setBatches(await ledger.all());
    } catch {
      // Ignore storage read failures when IndexedDB is unavailable.
    }
  }, [ledger]);

  useEffect(() => {
    void reloadBatches();
  }, [reloadBatches]);

  const computePlan = useCallback(
    (nextBundle: ImportBundle, nextExisting: ImportExisting, nextOptions: ImportOptions) => {
      try {
        setPlan(planImport(nextBundle, nextExisting, nextOptions));
        setErrorMessage(null);
      } catch (err) {
        setPlan(null);
        setErrorMessage(formatError(err, lang));
      }
    },
    [lang],
  );

  const handleReadTodoist = async () => {
    if (reading) return;
    const trimmed = token.trim();
    if (!trimmed) {
      setErrorMessage(copyFor("errorMissingToken", lang));
      return;
    }
    setReading(true);
    setErrorMessage(null);
    setResultBatch(null);
    try {
      await ensureCoreReady();
      const readBundle = await fetchTodoistBundle(trimmed);
      const nextExisting = await readImportExisting(snapshot, ledger);
      setBundle(readBundle);
      setExisting(nextExisting);
      computePlan(readBundle, nextExisting, options);
    } catch (err) {
      setBundle(null);
      setPlan(null);
      setErrorMessage(formatError(err, lang));
    } finally {
      // Clear the pasted personal token immediately after the read attempt.
      setToken("");
      setReading(false);
    }
  };

  const handleOptionChange = (patch: Partial<ImportOptions>) => {
    const nextOptions = { ...options, ...patch };
    setOptions(nextOptions);
    if (bundle && existing) {
      computePlan(bundle, existing, nextOptions);
    }
  };

  const handleApply = async () => {
    if (!plan || applying) return;
    setApplying(true);
    setErrorMessage(null);
    try {
      const applied = await applyImportPlan(plan, engine, ledger);
      setResultBatch(applied);
      setBundle(null);
      setPlan(null);
      setExisting(null);
      await reloadBatches();
    } catch (err) {
      setErrorMessage(formatError(err, lang));
      await reloadBatches();
      if (bundle) {
        const nextExisting = await readImportExisting(engine.getState().snapshot, ledger);
        setExisting(nextExisting);
        computePlan(bundle, nextExisting, options);
      }
    } finally {
      setApplying(false);
    }
  };

  const handleStartOver = () => {
    setToken("");
    setBundle(null);
    setExisting(null);
    setPlan(null);
    setResultBatch(null);
    setErrorMessage(null);
  };

  const handleUndoBatch = async (batchId: string) => {
    if (undoingId) return;
    setUndoingId(batchId);
    setUndoError(null);
    try {
      const res = await undoImportBatch(batchId, engine, ledger);
      setUndoResults((prev) => ({ ...prev, [batchId]: res }));
      setConfirmUndoId(null);
      await reloadBatches();
    } catch (err) {
      setUndoError(formatError(err, lang));
    } finally {
      setUndoingId(null);
    }
  };

  const unsupportedCoverage = useMemo(
    () => TODOIST_COVERAGE.filter((c) => c.disposition === "unsupported"),
    [],
  );

  const tasksToCreate = plan?.report.counts.task.create ?? 0;
  const importCtaLabel = applying
    ? copyFor("importing", lang)
    : tasksToCreate === 1
      ? copyFor("importButtonOne", lang)
      : tasksToCreate > 1
        ? copyFor("importButtonCount", lang, { count: String(tasksToCreate) })
        : copyFor("importButton", lang);

  return (
    <div className="space-y-4 py-2 text-xs">
      {/* Todoist source header */}
      <div className="space-y-1">
        <p className="font-medium text-[var(--text-primary)]">{sourceName}</p>
        {sourceDetail && (
          <p className="text-[11px] text-[var(--text-secondary)]">{sourceDetail}</p>
        )}
      </div>

      {errorMessage && (
        <p role="alert" className="text-[var(--overdue-red)]">
          {errorMessage}
        </p>
      )}

      {/* Step 3: Result */}
      {resultBatch ? (
        <div className="space-y-2.5 rounded-lg bg-[var(--bg-sidebar)] p-3">
          <p className="font-semibold text-[var(--text-primary)]">
            {resultBatch.state === "partial"
              ? copyFor("importStoppedEarly", lang)
              : copyFor("importComplete", lang)}
          </p>
          <div className="space-y-1">
            {IMPORT_ENTITIES.map((entity) => {
              const counts = resultBatch.report.counts[entity];
              const planned = counts ? counts.create + counts.merge : 0;
              const items = resultBatch.items.filter((i) => i.entity === entity);
              if (planned === 0 && items.length === 0) return null;
              const created = items.filter((i) => i.action === "create").length;
              const merged = items.filter((i) => i.action === "merge").length;
              const summary =
                merged > 0
                  ? copyFor("resultCreatedMerged", lang, {
                      created: String(created),
                      merged: String(merged),
                      planned: String(planned),
                    })
                  : copyFor("resultCreated", lang, {
                      created: String(created),
                      planned: String(planned),
                    });
              return (
                <div key={entity} className="flex items-center justify-between gap-2">
                  <span className="text-[var(--text-primary)]">{entityLabel(entity, lang)}</span>
                  <span className="text-[var(--text-secondary)]">{summary}</span>
                </div>
              );
            })}
          </div>
          <p className="text-[11px] text-[var(--text-secondary)]">
            {resultBatch.state === "partial"
              ? copyFor("importStoppedFooter", lang)
              : copyFor("importCompleteFooter", lang)}
          </p>
          <div className="pt-1">
            <button
              type="button"
              onClick={handleStartOver}
              className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              {copyFor("startOver", lang)}
            </button>
          </div>
        </div>
      ) : plan ? (
        /* Step 2: Preview */
        <div className="space-y-3 rounded-lg bg-[var(--bg-sidebar)] p-3">
          {/* Counts */}
          <div className="space-y-1.5">
            <p className="font-semibold text-[var(--text-primary)]">
              {copyFor("whatComesIn", lang)}
            </p>
            {IMPORT_ENTITIES.map((entity) => {
              const c = plan.report.counts[entity];
              if (!c || c.inSource === 0) return null;
              return (
                <div key={entity} className="flex items-baseline justify-between gap-2">
                  <span className="font-medium text-[var(--text-primary)]">
                    {entityLabel(entity, lang)}
                  </span>
                  <span className="text-right text-[var(--text-secondary)]">
                    {countsLine(c, lang)}
                  </span>
                </div>
              );
            })}
            {plan.report.danglingReferences > 0 && (
              <p className="text-[11px] text-[var(--text-secondary)]">
                {plan.report.danglingReferences === 1
                  ? copyFor("danglingOne", lang)
                  : copyFor("danglingMany", lang, {
                      count: String(plan.report.danglingReferences),
                    })}
              </p>
            )}
          </div>

          {/* Field mapping */}
          {plan.report.fields.length > 0 && (
            <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2.5">
              <p className="font-semibold text-[var(--text-primary)]">
                {copyFor("fieldsHeader", lang)}
              </p>
              {plan.report.fields.map((field) => (
                <div key={field.field} className="space-y-0.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[var(--text-primary)]">
                      {fieldLabel(field.field, lang)}
                    </span>
                    <span className="text-[var(--text-secondary)]">
                      {dispositionLabel(field.disposition, lang)}, {field.count}
                    </span>
                  </div>
                  {field.note && (
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      {registryText(field.note, lang)}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Declared unsupported / transformed items */}
          {(plan.report.adapterUnsupported.length > 0 || unsupportedCoverage.length > 0) && (
            <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2.5">
              <p className="font-semibold text-[var(--text-primary)]">
                {copyFor("notImportedHeader", lang)}
              </p>
              {plan.report.adapterUnsupported.map((loss, idx) => (
                <div key={`${loss.entity}-${loss.field}-${idx}`} className="flex items-baseline justify-between gap-2">
                  <span className="text-[var(--text-secondary)]">
                    {loss.note ? registryText(loss.note, lang) : fieldLabel(loss.field, lang)}
                  </span>
                  <span className="shrink-0 font-mono-tabular text-[var(--text-secondary)]">
                    {loss.count}
                  </span>
                </div>
              ))}
              {unsupportedCoverage.map((item) => (
                <div key={item.field} className="space-y-0.5">
                  <p className="text-[var(--text-primary)]">{fieldLabel(item.field, lang)}</p>
                  {item.note && (
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      {registryText(item.note, lang)}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Options */}
          <div className="space-y-1 border-t border-[var(--border-subtle)] pt-2">
            <p className="font-semibold text-[var(--text-primary)]">
              {copyFor("optionsHeader", lang)}
            </p>
            <ToggleRow
              label={copyFor("mergeMatchingTitles", lang)}
              checked={options.mergeMatchingTitles}
              onChange={(v) => handleOptionChange({ mergeMatchingTitles: v })}
            />
            <ToggleRow
              label={copyFor("reimportDeleted", lang)}
              checked={options.reimportDeleted}
              onChange={(v) => handleOptionChange({ reimportDeleted: v })}
            />
            <p className="text-[11px] text-[var(--text-secondary)]">
              {copyFor("optionsFooter", lang)}
            </p>
          </div>

          {/* Import / Start over buttons */}
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              disabled={applying || !planHasWork(plan)}
              onClick={() => void handleApply()}
              className="rounded-lg bg-[var(--accent)] px-3.5 py-1.5 font-medium disabled:opacity-40"
              style={{ color: "var(--accent-check)" }}
            >
              {importCtaLabel}
            </button>
            <button
              type="button"
              disabled={applying}
              onClick={handleStartOver}
              className="rounded-lg bg-[var(--bg-elevated)] px-3 py-1.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              {copyFor("startOver", lang)}
            </button>
          </div>
        </div>
      ) : (
        /* Step 1: Token form */
        <form
          className="space-y-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            void handleReadTodoist();
          }}
        >
          <div className="space-y-1">
            <label
              htmlFor="todoist-api-token"
              className="block text-[11px] font-medium text-[var(--text-secondary)]"
            >
              {copyFor("accountHeader", lang)}
            </label>
            <div className="flex items-center gap-2">
              <input
                id="todoist-api-token"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={token}
                disabled={reading}
                onChange={(e) => setToken(e.target.value)}
                placeholder={copyFor("tokenField", lang, { source: sourceName })}
                aria-label={copyFor("tokenField", lang, { source: sourceName })}
                className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:border-[var(--accent)] focus:outline-none"
              />
              <button
                type="submit"
                disabled={reading || token.trim().length === 0}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" />
                {reading
                  ? copyFor("readingSource", lang, { source: sourceName })
                  : copyFor("readAccount", lang, { source: sourceName })}
              </button>
            </div>
          </div>
          <p className="text-[11px] text-[var(--text-secondary)]">
            {copyFor("todoistTokenHelp", lang)}
          </p>
          <a
            href={TODOIST_TOKEN_SETTINGS_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)] hover:underline"
          >
            <span>{copyFor("todoistTokenLink", lang)}</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </form>
      )}

      {/* Past imports + Undo import */}
      {batches.length > 0 && (
        <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
          <p className="font-medium text-[var(--text-primary)]">{copyFor("pastImports", lang)}</p>
          {undoError && (
            <p role="alert" className="text-[var(--overdue-red)]">
              {undoError}
            </p>
          )}
          <div className="space-y-2">
            {batches.map((batch) => {
              const name =
                IMPORT_SOURCES.find((s) => s.id === batch.source.app)?.name ?? batch.source.app;
              const dateText = new Date(batch.startedAt).toLocaleString(lang, {
                dateStyle: "medium",
                timeStyle: "short",
              });
              const stateLine = batchStateLine(batch, undoResults[batch.id], lang);
              const canUndo = !batch.legacy && batch.state !== "undone";
              const isConfirming = confirmUndoId === batch.id;
              const isUndoing = undoingId === batch.id;

              return (
                <div
                  key={batch.id}
                  className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] p-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-medium text-[var(--text-primary)]">{name}</p>
                      <p className="text-[11px] text-[var(--text-secondary)]">{dateText}</p>
                      <p className="text-[11px] text-[var(--text-primary)]">
                        {batchCountsLine(batch, lang)}
                      </p>
                      {stateLine && (
                        <p className="text-[11px] text-[var(--text-secondary)]">{stateLine}</p>
                      )}
                    </div>
                    {canUndo && !isConfirming && (
                      <button
                        type="button"
                        disabled={undoingId !== null}
                        onClick={() => {
                          setConfirmUndoId(batch.id);
                          setUndoError(null);
                        }}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--overdue-red)] hover:bg-[var(--overdue-red)]/10 disabled:opacity-40"
                      >
                        <RotateCcw className="h-3 w-3" />
                        {copyFor("undoImport", lang)}
                      </button>
                    )}
                  </div>
                  {canUndo && isConfirming && (
                    <div className="space-y-1.5 rounded-md bg-[var(--bg-sidebar)] p-2">
                      <p className="font-medium text-[var(--text-primary)]">
                        {copyFor("undoConfirmTitle", lang)}
                      </p>
                      <p className="text-[11px] text-[var(--text-secondary)]">
                        {copyFor("undoConfirmBody", lang)}
                      </p>
                      <div className="flex items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          disabled={isUndoing}
                          onClick={() => void handleUndoBatch(batch.id)}
                          className="rounded px-2 py-1 font-medium text-[var(--overdue-red)] hover:bg-[var(--overdue-red)]/10 disabled:opacity-50"
                        >
                          {isUndoing ? copyFor("undoingImport", lang) : copyFor("undoImport", lang)}
                        </button>
                        <button
                          type="button"
                          disabled={isUndoing}
                          onClick={() => setConfirmUndoId(null)}
                          className="rounded px-2 py-1 font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                        >
                          {registryText(SURFACES_CATALOG.prompts.cancelTitle, lang)}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
