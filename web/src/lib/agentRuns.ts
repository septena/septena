// Agent run log copy and helpers (docs/TASK_FACTORY_SPEC.md §9, #1914).
// All copy comes from registry/agent-access.json `runs`.

import { AGENT_ACCESS, registryText } from "./generated/registries.ts";
import type { AgentRun } from "./types";

export function agentRunStateLabel(state: string, lang: string): string {
  const states = AGENT_ACCESS.runs.states as Record<string, string>;
  const raw = states[state] ?? state;
  return registryText(raw, lang);
}

export function agentRunReasonText(run: Pick<AgentRun, "reason" | "httpStatus">, lang: string): string | null {
  switch (run.reason) {
    case "webhook_failed":
      if (run.httpStatus && run.httpStatus > 0) {
        return registryText(AGENT_ACCESS.runs.reasons.webhook_failed_status, lang, { status: String(run.httpStatus) });
      }
      return registryText(AGENT_ACCESS.runs.reasons.webhook_failed, lang);
    case "webhook_disabled":
      return registryText(AGENT_ACCESS.runs.reasons.webhook_disabled, lang);
    case "claim_timeout":
      return registryText(AGENT_ACCESS.runs.reasons.claim_timeout, lang);
    default:
      return null;
  }
}

export function latestFailedRun(runs: readonly AgentRun[] | undefined): AgentRun | null {
  const first = runs?.[0];
  return first && first.state === "failed" ? first : null;
}

export function agentRunRetryNote(outcome: "ok" | "paused" | "stopped" | "stale" | "failed", lang: string): string | null {
  switch (outcome) {
    case "ok":
      return registryText(AGENT_ACCESS.runs.retrying, lang);
    case "paused":
      return registryText(AGENT_ACCESS.runs.paused, lang);
    case "stopped":
      return registryText(AGENT_ACCESS.runs.stopped, lang);
    case "failed":
      return registryText("Change wasn’t saved", lang);
    case "stale":
      return null;
  }
}
