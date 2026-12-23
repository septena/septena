import { z } from "zod";
import { deriveSigningKey } from "../api/session.js";
import type { Env } from "../env.js";
import { PROPOSAL_SOURCES, type ProposalSource } from "../store/agentOutcomes.js";

// `proposal_source` at the MCP boundary (ADR 0099, docs/AGENT_SURFACE_SPEC.md
// "Outcomes"). The group (a sender's domain, a meeting series, a channel, a
// repository) is personal text. This file turns it into a keyed hash before
// anything else reads the call: the store, the idempotency hash, a log and a
// result never get the plain value. No message here repeats what was sent.

export const PROPOSAL_SOURCE_FIELD = "proposal_source";
export const PROPOSAL_SOURCE_TOOLS: ReadonlySet<string> = new Set(["tasks_create", "tasks_find_by_ref"]);

const GROUP_MAX = 200;
const GROUP_KEY_LABEL = "septena:proposal-group:v1";
const groupRule = { message: `expected text of 1 to ${GROUP_MAX} characters` };

export const zProposalSource = z.object({
  source: z.enum(PROPOSAL_SOURCES, { errorMap: () => ({ message: `expected one of ${PROPOSAL_SOURCES.join(", ")}` }) }),
  group: z.string().transform((g) => g.trim().toLowerCase()).pipe(z.string().min(1, groupRule).max(GROUP_MAX, groupRule)).optional(),
}).superRefine((p, ctx) => {
  if (p.source === "email" && p.group?.includes("@")) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["group"], message: "for email is the sender's domain, never an address" });
  }
});

/// The source as the store may keep it. The hash is bound to the account, so
/// one domain has another hash in every account. Null when a group cannot be
/// hashed (no usable signing key): the call runs without outcomes.
export async function sealProposalSource(
  env: Env, userId: string, { source, group }: z.infer<typeof zProposalSource>,
): Promise<ProposalSource | null> {
  if (group === undefined) return { source };
  const key = await deriveSigningKey(env, GROUP_KEY_LABEL);
  if (!key) return null;
  const message = new TextEncoder().encode(JSON.stringify([userId, source, group]));
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, message)).slice(0, 16);
  return { source, groupHash: [...mac].map((b) => b.toString(16).padStart(2, "0")).join("") };
}
