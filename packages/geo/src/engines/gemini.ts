// Gemini stand-in: the Gemini API with Google Search grounding.
import { dedupe, looksLikeDomain, normalizeUrl, type Citation } from "../util";
import { postJson } from "./http";
import type { Engine, EngineResult } from "./types";

export const gemini: Engine = {
  id: "gemini",
  label: "Gemini",
  provider: "Google",
  keyProvider: "gemini",
  defaultModel: "gemini-flash-latest",
  async run({ prompt, apiKey, model, signal }) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const data = await postJson(url, {
      headers: { "x-goog-api-key": apiKey },
      body: { contents: [{ role: "user", parts: [{ text: prompt }] }], tools: [{ google_search: {} }] },
      signal
    });
    return parseGemini(data, model);
  }
};

export function parseGemini(data: any, requestedModel = ""): EngineResult {
  const candidate = data?.candidates?.[0] ?? {};
  const answer = (candidate.content?.parts ?? [])
    .filter((p: any) => typeof p.text === "string" && !p.thought)
    .map((p: any) => p.text)
    .join("")
    .trim();
  const meta = candidate.groundingMetadata ?? {};
  const supported = new Set<number>((meta.groundingSupports ?? []).flatMap((s: any) => s.groundingChunkIndices ?? []));
  // Gemini links go through a Google redirect, so the real site is in the
  // title (or the newer `domain` field), not in the URL.
  const citations: Citation[] = [];
  const seen = new Set<string>();
  (meta.groundingChunks ?? []).forEach((chunk: any, i: number) => {
    const web = chunk?.web;
    if (!web?.uri) return;
    const url = normalizeUrl(web.uri);
    if (seen.has(url)) return;
    seen.add(url);
    const title = String(web.title ?? "");
    const domain = String(web.domain || (looksLikeDomain(title) ? title.toLowerCase().replace(/^www\./, "") : ""));
    citations.push({ url, title, domain: domain || undefined, kind: supported.has(i) || !supported.size ? "cited" : "source" });
  });
  const usage = data?.usageMetadata ?? {};
  return {
    answer,
    citations,
    searchQueries: dedupe(meta.webSearchQueries ?? []),
    model: data?.modelVersion || requestedModel,
    inputTokens: usage.promptTokenCount ?? 0,
    outputTokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0),
    requests: 1
  };
}
