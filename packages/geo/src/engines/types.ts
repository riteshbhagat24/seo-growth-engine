import type { KeyProvider } from "@sge/core";
import type { Citation } from "../util";

export type EngineId = "chatgpt" | "claude" | "gemini" | "perplexity";
export const ENGINE_IDS: readonly EngineId[] = ["chatgpt", "claude", "gemini", "perplexity"];
export const isEngineId = (v: unknown): v is EngineId => typeof v === "string" && (ENGINE_IDS as readonly string[]).includes(v);

export interface EngineRunInput {
  prompt: string;
  /** ISO 3166-1 alpha-2, for location-aware search. */
  country: string | null;
  apiKey: string;
  model: string;
  signal: AbortSignal;
}

/** Every adapter returns the same shape. */
export interface EngineResult {
  answer: string;
  citations: Citation[];
  searchQueries: string[];
  /** The model that actually answered (may differ from the requested one after a fallback). */
  model: string;
  inputTokens: number;
  outputTokens: number;
  searches?: number;
  requests?: number;
  /** Real cost when the provider reports it. */
  costUsd?: number;
}

export interface Engine {
  id: EngineId;
  label: string;
  provider: string;
  keyProvider: KeyProvider;
  defaultModel: string;
  run(input: EngineRunInput): Promise<EngineResult>;
}

/** A failed engine call. `retryable` = worth asking again later (rate limit, timeout, server error). */
export class EngineError extends Error {
  constructor(
    message: string,
    readonly status = 0,
    readonly retryable = false
  ) {
    super(message);
    this.name = "EngineError";
  }
}
