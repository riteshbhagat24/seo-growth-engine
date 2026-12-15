// Scores one answer: which tracked entities it mentions, where they rank, how
// they come across, and which other brands it recommends. Uses Claude Haiku when
// an Anthropic key is set (and scoring is not switched to rules), else the rules.
import { estimateCost } from "../pricing";
import type { Entity } from "../types";
import { cleanDomain, domainMatches, domainOf, type Citation } from "../util";
import { detectEntities, type EntityScore } from "./detect";
import { llmAnalyze, SCORING_MODEL } from "./llm";

export { detectEntities, listItems, matcherFor, rankEntities, scoreSentence, sentencesOf } from "./detect";
export { SCORING_MODEL } from "./llm";

export interface Scored {
  scores: Map<string, EntityScore>;
  otherBrands: string[];
  analyzer: "claude" | "rules";
  costUsd: number;
  /** Why Claude scoring was skipped or failed (rules were used instead). */
  note?: string;
}

export async function scoreAnswer(o: {
  answer: string;
  entities: Entity[];
  category: string | null;
  anthropicKey: string | null;
  signal?: AbortSignal;
}): Promise<Scored> {
  const rules = detectEntities(o.answer, o.entities);
  if (!o.anthropicKey || !o.answer.trim()) return { scores: rules, otherBrands: [], analyzer: "rules", costUsd: 0 };
  try {
    const llm = await llmAnalyze(o.answer, o.entities, o.category, o.anthropicKey, o.signal);
    const scores = new Map<string, EntityScore>();
    for (const e of o.entities) {
      const c = llm.byKey.get(e.key);
      const r = rules.get(e.key)!;
      if (!c) {
        scores.set(e.key, r);
        continue;
      }
      const mentioned = c.mentioned && c.sentiment !== "not_mentioned";
      scores.set(e.key, {
        mentioned,
        rank: mentioned && c.rank && c.rank > 0 && c.rank <= 50 ? c.rank : null,
        sentiment: mentioned ? (c.sentiment === "not_mentioned" ? "neutral" : c.sentiment) : null,
        evidence: mentioned ? (c.evidence.trim().slice(0, 240) || r.evidence) : null
      });
    }
    const tracked = new Set(o.entities.flatMap((e) => [e.name, ...e.aliases].map((n) => n.toLowerCase())));
    const otherBrands = llm.otherBrands.filter((b) => !tracked.has(b.toLowerCase()));
    const costUsd = estimateCost(llm.model || SCORING_MODEL, { inputTokens: llm.inputTokens, outputTokens: llm.outputTokens, requests: 0 });
    return { scores, otherBrands, analyzer: "claude", costUsd };
  } catch (err) {
    return { scores: rules, otherBrands: [], analyzer: "rules", costUsd: 0, note: (err as Error).message.slice(0, 200) };
  }
}

/** Whose site a cited page is: the brand, a competitor, or nobody tracked. */
export function ownerOf(citation: Citation, entities: Entity[]): { domain: string; ownerKey: string | null } {
  const domain = citation.domain ? cleanDomain(citation.domain) : domainOf(citation.url);
  const owner = entities.find((e) => e.domain && domainMatches(domain, cleanDomain(e.domain)));
  return { domain, ownerKey: owner?.key ?? null };
}
