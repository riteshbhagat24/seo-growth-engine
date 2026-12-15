// Optional Claude help for the content pages (prompt ideas, the brand-fact
// accuracy check, draft reviews). One small Claude Haiku call each, only for
// websites in live mode with an Anthropic key, and charged to the same monthly
// spending cap as scans. Everything sent is wrapped as data, and the system
// prompts say to ignore instructions inside it: AI answers and drafts are
// untrusted text.
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import { workspaceApiKey } from "@sge/core";
import { anthropicClient } from "./engines/claude";
import { estimateCost } from "./pricing";
import { budgetState } from "./scans";
import type { SqlTx } from "./sql";

export const ASSIST_MODEL = "claude-haiku-5-5";

/** Longest a page waits for Claude before giving up (the web app's request budget is about a minute). */
const ASSIST_TIMEOUT_MS = 45_000;

export type AssistReason = "simulated" | "no_key" | "budget" | "no_settings";

export interface AssistAvailability {
  available: boolean;
  reason: AssistReason | null;
  model: string;
  /** Rough cost of one request, shown before running it. */
  estCostUsd: number;
}

export interface AssistRequest<S extends z.ZodType> {
  apiKey: string;
  system: string;
  content: string;
  schema: S;
  maxTokens?: number;
}

export interface AssistResult<T> {
  parsed: T;
  model: string;
  costUsd: number;
}

export type AskFn = <S extends z.ZodType>(req: AssistRequest<S>) => Promise<AssistResult<z.output<S>>>;

/** What the services need from the outside world; tests pass fakes. */
export interface AssistDeps {
  ask: AskFn;
  apiKey: (tx: SqlTx) => Promise<string | null>;
}

export class AssistError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AssistError";
  }
}

export const askClaude: AskFn = async ({ apiKey, system, content, schema, maxTokens = 4000 }) => {
  const res = await anthropicClient(apiKey).messages.parse(
    {
      model: ASSIST_MODEL,
      max_tokens: maxTokens,
      output_config: { effort: "low", format: zodOutputFormat(schema) },
      system,
      messages: [{ role: "user", content }]
    },
    { signal: AbortSignal.timeout(ASSIST_TIMEOUT_MS) }
  );
  if (res.stop_reason === "refusal" || res.stop_reason === "max_tokens" || !res.parsed_output) {
    throw new AssistError(`Claude gave no usable result (stop reason: ${res.stop_reason ?? "unknown"}).`);
  }
  const costUsd = estimateCost(ASSIST_MODEL, { inputTokens: res.usage.input_tokens ?? 0, outputTokens: res.usage.output_tokens ?? 0, requests: 0 });
  return { parsed: res.parsed_output as never, model: res.model, costUsd };
};

export const liveAssist: AssistDeps = {
  ask: askClaude,
  apiKey: (tx) => workspaceApiKey(tx.tx, tx.orgId, "anthropic")
};

export const assistEstimate = (inputTokens: number, outputTokens: number) => estimateCost(ASSIST_MODEL, { inputTokens, outputTokens, requests: 0 });

/** Whether Claude can run for this website right now, and what one request roughly costs. */
export async function assistAvailability(tx: SqlTx, mode: string | null, estCostUsd: number, deps: AssistDeps): Promise<AssistAvailability & { apiKey: string | null }> {
  const base = { model: ASSIST_MODEL, estCostUsd };
  if (!mode) return { ...base, available: false, reason: "no_settings", apiKey: null };
  if (mode !== "live") return { ...base, available: false, reason: "simulated", apiKey: null };
  const apiKey = await deps.apiKey(tx);
  if (!apiKey) return { ...base, available: false, reason: "no_key", apiKey: null };
  const budget = await budgetState(tx);
  if (budget.remainingUsd < estCostUsd) return { ...base, available: false, reason: "budget", apiKey: null };
  return { ...base, available: true, reason: null, apiKey };
}

/** The sentence a page shows when Claude can't run. */
export function assistUnavailableMessage(reason: AssistReason | null, what: string): string {
  switch (reason) {
    case "simulated":
      return `${what} needs live mode. Simulated websites never call an AI API.`;
    case "no_key":
      return `${what} needs an Anthropic API key. Add it under Settings → Integrations.`;
    case "budget":
      return `This month's AI spending cap has been reached. An owner or admin can raise it under Settings → Integrations.`;
    case "no_settings":
      return "Set up AI visibility tracking first.";
    default:
      return "";
  }
}

/** A user-facing message for a failed Claude request. Never echoes the API's raw error text. */
export function assistFailure(e: unknown): AssistError {
  if (e instanceof AssistError) return e;
  const status = typeof (e as { status?: unknown })?.status === "number" ? (e as { status: number }).status : null;
  const name = (e as { name?: string })?.name ?? "";
  if (status === 401 || status === 403) return new AssistError("Anthropic rejected the API key. Check it under Settings → Integrations.");
  if (status === 429) return new AssistError("Anthropic is rate-limiting this key right now. Try again in a minute.");
  if (status && status >= 500) return new AssistError("Anthropic's API had a problem. Try again in a minute.");
  if (name === "TimeoutError" || name === "AbortError" || /timed? ?out/i.test(String((e as Error)?.message ?? ""))) {
    return new AssistError("Claude took too long to answer. Try again.");
  }
  return new AssistError(`Claude request failed${status ? ` (HTTP ${status})` : ""}. Try again.`);
}
