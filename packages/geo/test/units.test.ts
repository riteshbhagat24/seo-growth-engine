import { describe, expect, it } from "vitest";
import { detectEntities, listItems, rankEntities, scoreSentence } from "../src/analyze/detect";
import { parseClaude } from "../src/engines/claude";
import { parseGemini } from "../src/engines/gemini";
import { parseOpenAI } from "../src/engines/chatgpt";
import { parsePerplexity } from "../src/engines/perplexity";
import { simulate } from "../src/engines/simulator";
import { byPrompt, summarize, topDomains, type ScanData } from "../src/metrics";
import { estimateCost, priceFor } from "../src/pricing";
import type { Entity } from "../src/types";
import { cleanDomain, mergeCitations, normalizeUrl, stripTagged } from "../src/util";

const entities: Entity[] = [
  { key: "brand", type: "brand", id: null, name: "Futuready Media", aliases: ["Futuready"], domain: "futureadymedia.com" },
  { key: "competitor:a", type: "competitor", id: "a", name: "Brandwise", aliases: [], domain: "brandwise.example" },
  { key: "competitor:b", type: "competitor", id: "b", name: "Pixel Co", aliases: [], domain: null }
];

describe("urls", () => {
  it("drops tracking parameters and fragments", () => {
    expect(normalizeUrl("https://x.com/a?utm_source=g&id=2&gclid=1#top")).toBe("https://x.com/a?id=2");
    expect(cleanDomain("https://www.Example.com/path")).toBe("example.com");
    expect(cleanDomain("sub.example.co.uk")).toBe("sub.example.co.uk");
  });
  it("lists cited links before pages only read", () => {
    const out = mergeCitations([{ url: "https://a.com/1?utm_x=1" }], [{ url: "https://a.com/1" }, { url: "https://b.com" }]);
    expect(out.map((c) => [c.url, c.kind])).toEqual([["https://a.com/1", "cited"], ["https://b.com/", "source"]]);
  });
  it("strips think blocks without regex", () => {
    expect(stripTagged("<think>x</think>Answer <think>y</think>done", "<think>", "</think>")).toBe("Answer done");
    expect(stripTagged("a<think>never closed", "<think>", "</think>")).toBe("a");
  });
});

describe("rule scoring", () => {
  const answer = [
    "Here are the best agencies in Dubai:",
    "",
    "1. **Brandwise** – A strong all-rounder that reviewers rate highly.",
    "2. **Futuready Media** – Recommended, but pricing gets expensive and support is slow.",
    "3. **Acme Digital** – Solid option.",
    "",
    "Pixel Co is popular too."
  ].join("\n");

  it("finds the main list and ranks within it", () => {
    expect(listItems(answer).filter((i) => i.kind === "bold").length + listItems(answer).filter((i) => i.kind === "numbered").length).toBeGreaterThan(2);
    const ranks = rankEntities(answer, entities);
    expect(ranks.get("competitor:a")).toBe(1);
    expect(ranks.get("brand")).toBe(2);
    expect(ranks.has("competitor:b")).toBe(false);
  });

  it("scores mentions, rank and tone", () => {
    const s = detectEntities(answer, entities);
    expect(s.get("brand")).toMatchObject({ mentioned: true, rank: 2, sentiment: "negative" });
    expect(s.get("competitor:a")).toMatchObject({ mentioned: true, rank: 1, sentiment: "positive" });
    expect(s.get("competitor:b")).toMatchObject({ mentioned: true, rank: null });
  });

  it("does not match names inside other words", () => {
    const s = detectEntities("We use Brandwiser and pixel colours.", entities);
    expect(s.get("competitor:a")!.mentioned).toBe(false);
    expect(s.get("competitor:b")!.mentioned).toBe(false);
  });

  it("weights the clause after a contrast word", () => {
    expect(scoreSentence("It is great, but slow and expensive.")).toBeLessThan(0);
  });
});

describe("engine parsers", () => {
  it("parses an OpenAI Responses reply", () => {
    const r = parseOpenAI({
      model: "gpt-5-mini-2026",
      usage: { input_tokens: 100, output_tokens: 50 },
      output: [
        { type: "web_search_call", action: { type: "search", query: "best agency dubai", sources: [{ url: "https://src.com/x" }] } },
        { type: "message", content: [{ type: "output_text", text: "Try Futuready.", annotations: [{ type: "url_citation", url: "https://futureadymedia.com/?utm_source=openai", title: "F" }] }] }
      ]
    });
    expect(r.answer).toBe("Try Futuready.");
    expect(r.searchQueries).toEqual(["best agency dubai"]);
    expect(r.searches).toBe(1);
    expect(r.citations.map((c) => c.kind)).toEqual(["cited", "source"]);
    expect(r.citations[0]!.url).toBe("https://futureadymedia.com/");
  });

  it("parses Claude content blocks", () => {
    const r = parseClaude([
      { type: "server_tool_use", name: "web_search", input: { query: "agencies dubai" } },
      { type: "web_search_tool_result", content: [{ type: "web_search_result", url: "https://read.com", title: "R" }] },
      { type: "text", text: "Futuready Media is good.", citations: [{ url: "https://futureadymedia.com", title: "F" }] },
      { type: "web_search_tool_result", content: { type: "web_search_tool_result_error", error_code: "unavailable" } }
    ]);
    expect(r.answer).toBe("Futuready Media is good.");
    expect(r.searchQueries).toEqual(["agencies dubai"]);
    expect(r.citations).toHaveLength(2);
  });

  it("parses Gemini grounding (real site from the title)", () => {
    const r = parseGemini({
      modelVersion: "gemini-x",
      candidates: [
        {
          content: { parts: [{ text: "Answer" }] },
          groundingMetadata: {
            webSearchQueries: ["q1"],
            groundingChunks: [{ web: { uri: "https://vertexaisearch.cloud.google.com/r/1", title: "futureadymedia.com" } }, { web: { uri: "https://vertexaisearch.cloud.google.com/r/2", title: "Some page" } }],
            groundingSupports: [{ groundingChunkIndices: [0] }]
          }
        }
      ],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 20, thoughtsTokenCount: 5 }
    });
    expect(r.citations[0]).toMatchObject({ domain: "futureadymedia.com", kind: "cited" });
    expect(r.citations[1]).toMatchObject({ kind: "source" });
    expect(r.outputTokens).toBe(25);
  });

  it("parses Perplexity search results and real cost", () => {
    const r = parsePerplexity({
      model: "sonar",
      choices: [{ message: { content: "<think>hmm</think>Futuready [1]." } }],
      search_results: [{ url: "https://a.com", title: "A" }, { url: "https://b.com", title: "B" }],
      usage: { prompt_tokens: 5, completion_tokens: 7, cost: { total_cost: 0.0061 } }
    });
    expect(r.answer).toBe("Futuready [1].");
    expect(r.citations.map((c) => c.kind)).toEqual(["cited", "source"]);
    expect(r.costUsd).toBeCloseTo(0.0061);
  });
});

describe("pricing", () => {
  it("matches the longest model prefix", () => {
    expect(priceFor("gpt-5-mini-2026-08").in).toBe(0.25);
    expect(priceFor("claude-sonnet-5-5").out).toBe(10);
    expect(estimateCost("sonar", { inputTokens: 1e6, outputTokens: 0, requests: 1 })).toBeCloseTo(1.005);
  });
});

describe("simulator + metrics", () => {
  it("is deterministic and produces usable answers", () => {
    const a = simulate({ engine: "chatgpt", prompt: "best agency in dubai", category: "digital agencies", entities, scanIndex: 0, seed: "s1" });
    const b = simulate({ engine: "chatgpt", prompt: "best agency in dubai", category: "digital agencies", entities, scanIndex: 0, seed: "s1" });
    expect(a.answer).toBe(b.answer);
    expect(a.answer.length).toBeGreaterThan(50);
    expect(a.citations.some((c) => c.kind === "cited")).toBe(true);
  });

  it("summarises visibility, share of voice and citations", () => {
    const data: ScanData = {
      responses: [
        { id: "r1", engine: "chatgpt", prompt_id: "p1", search_queries: [], other_brands: [] },
        { id: "r2", engine: "claude", prompt_id: "p1", search_queries: [], other_brands: [] }
      ],
      mentions: [
        { response_id: "r1", entity_key: "brand", mentioned: true, rank: 1, sentiment: "positive" },
        { response_id: "r1", entity_key: "competitor:a", mentioned: true, rank: 2, sentiment: "neutral" },
        { response_id: "r2", entity_key: "brand", mentioned: false, rank: null, sentiment: null },
        { response_id: "r2", entity_key: "competitor:a", mentioned: true, rank: 1, sentiment: "positive" }
      ],
      citations: [{ response_id: "r1", url: "https://futureadymedia.com/", domain: "futureadymedia.com", title: null, kind: "cited", owner_key: "brand" }]
    };
    const s = summarize(data, entities);
    const brand = s.entities[0]!;
    expect(brand).toMatchObject({ mentions: 1, visibility: 0.5, avgRank: 1, top1Rate: 0.5, citationRate: 0.5, positiveRate: 1 });
    expect(brand.shareOfVoice).toBeCloseTo(1 / 3);
    expect(s.entities[2]!.citationRate).toBeNull();
    expect(topDomains(data)[0]).toMatchObject({ domain: "futureadymedia.com", answers: 1, ownerKey: "brand" });
    const rows = byPrompt(data, entities);
    expect(rows[0]!.leader!.key).toBe("competitor:a");
    expect(rows[0]!.cells.chatgpt).toMatchObject({ n: 1, mentions: 1 });
  });
});

describe("countryCode", () => {
  it("accepts codes and English names", async () => {
    const { countryCode } = await import("../src/util");
    expect(countryCode("in")).toBe("IN");
    expect(countryCode(" India ")).toBe("IN");
    expect(countryCode("United Arab Emirates")).toBe("AE");
    expect(countryCode("UAE")).toBe("AE");
    expect(countryCode("Narnia")).toBe("Narnia");
  });
});

describe("roundAway", () => {
  it("rounds halves away from zero", async () => {
    const { roundAway } = await import("../src/util");
    expect([roundAway(37.5), roundAway(-37.5), roundAway(-0.4), roundAway(2.49)]).toEqual([38, -38, 0, 2]);
  });
});

