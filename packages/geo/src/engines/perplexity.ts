// Perplexity: the Sonar API, which always searches the web.
import { normalizeUrl, stripTagged, type Citation } from "../util";
import { postJson } from "./http";
import type { Engine, EngineResult } from "./types";

export const perplexity: Engine = {
  id: "perplexity",
  label: "Perplexity",
  provider: "Perplexity",
  keyProvider: "perplexity",
  defaultModel: "sonar",
  async run({ prompt, country, apiKey, model, signal }) {
    const body: Record<string, unknown> = { model, messages: [{ role: "user", content: prompt }] };
    if (country) body.web_search_options = { user_location: { country } };
    const data = await postJson("https://api.perplexity.ai/chat/completions", { headers: { authorization: `Bearer ${apiKey}` }, body, signal });
    return parsePerplexity(data, model);
  }
};

export function parsePerplexity(data: any, requestedModel = "sonar"): EngineResult {
  const answer = stripTagged(String(data?.choices?.[0]?.message?.content ?? ""), "<think>", "</think>").trim();
  const results: { url: string; title: string }[] = data?.search_results?.length
    ? data.search_results.map((r: any) => ({ url: r.url, title: r.title ?? "" }))
    : (data?.citations ?? []).map((url: string) => ({ url, title: "" }));
  // Answers point at sources with [1], [2] ... markers (1-based).
  const referenced = new Set([...answer.matchAll(/\[(\d{1,2})\]/g)].map((m) => Number(m[1]) - 1));
  const seen = new Set<string>();
  const citations: Citation[] = [];
  results.forEach((r, i) => {
    if (!r.url) return;
    const url = normalizeUrl(r.url);
    if (seen.has(url)) return;
    seen.add(url);
    citations.push({ url, title: r.title, kind: referenced.has(i) || !referenced.size ? "cited" : "source" });
  });
  const cost = Number(data?.usage?.cost?.total_cost);
  return {
    answer,
    citations,
    searchQueries: [], // Sonar does not report the searches it ran.
    model: data?.model || requestedModel,
    inputTokens: data?.usage?.prompt_tokens ?? 0,
    outputTokens: data?.usage?.completion_tokens ?? 0,
    requests: 1,
    costUsd: Number.isFinite(cost) ? cost : undefined
  };
}
