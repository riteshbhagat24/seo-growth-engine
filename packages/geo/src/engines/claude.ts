// Claude stand-in: the Messages API with the web search server tool.
import Anthropic from "@anthropic-ai/sdk";
import { dedupe, mergeCitations } from "../util";
import { EngineError, type Engine, type EngineResult } from "./types";

export const CLAUDE_MODELS = ["claude-sonnet-5-5", "claude-opus-5-5"] as const;

/** The server-side search loop can pause; the turn is sent back to resume it, at most this often. */
const MAX_CONTINUATIONS = 3;

export function anthropicClient(apiKey: string): Anthropic {
  // Retries stay low: the job queue retries the whole answer later if needed.
  return new Anthropic({ apiKey, maxRetries: 1, timeout: 120_000 });
}

export const claude: Engine = {
  id: "claude",
  label: "Claude",
  provider: "Anthropic",
  keyProvider: "anthropic",
  defaultModel: "claude-sonnet-5-5",
  async run({ prompt, country, apiKey, model, signal }) {
    const client = anthropicClient(apiKey);
    const tool: Anthropic.Beta.BetaWebSearchTool20260318 = { type: "web_search_20260318", name: "web_search", max_uses: 3 };
    if (country) tool.user_location = { type: "approximate", country };
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: prompt }];
    const blocks: Anthropic.Beta.BetaContentBlock[] = [];
    let answeredBy = model;
    let inputTokens = 0;
    let outputTokens = 0;
    let searches = 0;

    for (let turn = 0; turn <= MAX_CONTINUATIONS; turn++) {
      let res: Anthropic.Beta.BetaMessage;
      try {
        res = await client.beta.messages.create(
          {
            model,
            max_tokens: 16000,
            // If a safety check declines the request, the API answers with a fallback
            // model in the same call; res.model records which model answered.
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            output_config: { effort: "low" },
            tools: [tool],
            messages
          },
          { signal }
        );
      } catch (err) {
        throw toEngineError(err, signal);
      }
      answeredBy = res.model;
      blocks.push(...res.content);
      inputTokens += (res.usage.input_tokens ?? 0) + (res.usage.cache_creation_input_tokens ?? 0) + (res.usage.cache_read_input_tokens ?? 0);
      outputTokens += res.usage.output_tokens ?? 0;
      searches += res.usage.server_tool_use?.web_search_requests ?? 0;
      if (res.stop_reason === "refusal") {
        const why = res.stop_details?.explanation || res.stop_details?.category || "no reason given";
        throw new EngineError(`Claude declined to answer (${why})`, 200, false);
      }
      if (res.stop_reason !== "pause_turn") break;
      messages.push({ role: "assistant", content: res.content });
    }
    return { ...parseClaude(blocks), model: answeredBy, inputTokens, outputTokens, searches };
  }
};

export function parseClaude(blocks: readonly { type: string; [k: string]: any }[]): Pick<EngineResult, "answer" | "citations" | "searchQueries"> {
  let answer = "";
  const cited: { url: string; title: string }[] = [];
  const sources: { url: string; title: string }[] = [];
  const queries: string[] = [];
  for (const b of blocks) {
    if (b.type === "text") {
      answer += b.text;
      for (const c of b.citations ?? []) if (c.url) cited.push({ url: c.url, title: c.title ?? "" });
    } else if (b.type === "server_tool_use" && b.name === "web_search" && b.input?.query) {
      queries.push(b.input.query);
    } else if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
      // A failed search returns an error object instead of a list.
      for (const r of b.content) if (r.type === "web_search_result" && r.url) sources.push({ url: r.url, title: r.title ?? "" });
    }
  }
  return { answer: answer.trim(), citations: mergeCitations(cited, sources), searchQueries: dedupe(queries) };
}

export function toEngineError(err: unknown, signal?: AbortSignal): EngineError {
  if (signal?.aborted || err instanceof Anthropic.APIUserAbortError) return new EngineError("The engine took too long to answer", 0, true);
  if (err instanceof Anthropic.AuthenticationError) return new EngineError("Anthropic rejected the API key. Check it in Settings → Integrations.", 401, false);
  if (err instanceof Anthropic.PermissionDeniedError) return new EngineError(`Anthropic refused the request: ${err.message}`, 403, false);
  if (err instanceof Anthropic.RateLimitError) return new EngineError("Anthropic rate limit hit; will try again.", 429, true);
  if (err instanceof Anthropic.BadRequestError) return new EngineError(`Anthropic rejected the request: ${err.message}`, 400, false);
  if (err instanceof Anthropic.APIConnectionError) return new EngineError(`Could not reach Anthropic: ${err.message}`, 0, true);
  if (err instanceof Anthropic.APIError) return new EngineError(`Anthropic API error ${err.status ?? ""}: ${err.message}`, err.status ?? 0, (err.status ?? 500) >= 500);
  return new EngineError((err as Error)?.message ?? String(err), 0, false);
}
