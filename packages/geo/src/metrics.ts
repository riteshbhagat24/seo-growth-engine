// Turns stored answers into the numbers the pages show. Pure functions over
// one scan's rows (a scan is at most a few thousand rows).
import { ENGINE_IDS, type EngineId } from "./engines/types";
import type { Entity } from "./types";
import { mean, ratio } from "./util";

export interface ResponseRow {
  id: string;
  engine: EngineId;
  prompt_id: string;
  search_queries: string[];
  other_brands: string[];
}
export interface MentionRow {
  response_id: string;
  entity_key: string;
  mentioned: boolean;
  rank: number | null;
  sentiment: "positive" | "neutral" | "negative" | null;
  /** The sentence the score is based on (may be empty). */
  evidence?: string | null;
}
export interface CitationRow {
  response_id: string;
  url: string;
  domain: string;
  title: string | null;
  kind: "cited" | "source";
  owner_key: string | null;
}
export interface ScanData {
  responses: ResponseRow[];
  mentions: MentionRow[];
  citations: CitationRow[];
}

export interface EntitySummary {
  key: string;
  type: "brand" | "competitor";
  name: string;
  /** Answers that mention it. */
  mentions: number;
  /** Share of answers that mention it. */
  visibility: number | null;
  /** Its mentions as a share of all tracked mentions. */
  shareOfVoice: number | null;
  /** Average position in ranked lists (1 = first). */
  avgRank: number | null;
  /** Share of answers that put it first. */
  top1Rate: number | null;
  /** Share of answers that cite its website (null when no domain is known). */
  citationRate: number | null;
  sentiment: { positive: number; neutral: number; negative: number };
  /** Positive share of the answers that mention it. */
  positiveRate: number | null;
}

export interface Summary {
  n: number;
  entities: EntitySummary[];
}

export function subset(data: ScanData, keep: (r: ResponseRow) => boolean): ScanData {
  const responses = data.responses.filter(keep);
  const ids = new Set(responses.map((r) => r.id));
  return {
    responses,
    mentions: data.mentions.filter((m) => ids.has(m.response_id)),
    citations: data.citations.filter((c) => ids.has(c.response_id))
  };
}

export function summarize(data: ScanData, entities: Entity[]): Summary {
  const n = data.responses.length;
  const byEntity = new Map<string, MentionRow[]>();
  for (const m of data.mentions) {
    if (!m.mentioned) continue;
    const list = byEntity.get(m.entity_key) ?? [];
    list.push(m);
    byEntity.set(m.entity_key, list);
  }
  const totalMentions = [...byEntity.values()].reduce((s, l) => s + l.length, 0);
  const citedBy = new Map<string, Set<string>>();
  for (const c of data.citations) {
    if (c.kind !== "cited" || !c.owner_key) continue;
    const set = citedBy.get(c.owner_key) ?? new Set<string>();
    set.add(c.response_id);
    citedBy.set(c.owner_key, set);
  }
  return {
    n,
    entities: entities.map((e) => {
      const list = byEntity.get(e.key) ?? [];
      const ranks = list.map((m) => m.rank).filter((r): r is number => typeof r === "number");
      const sentiment = { positive: 0, neutral: 0, negative: 0 };
      for (const m of list) if (m.sentiment) sentiment[m.sentiment]++;
      return {
        key: e.key,
        type: e.type,
        name: e.name,
        mentions: list.length,
        visibility: ratio(list.length, n),
        shareOfVoice: ratio(list.length, totalMentions),
        avgRank: mean(ranks),
        top1Rate: ratio(ranks.filter((r) => r === 1).length, n),
        citationRate: e.domain ? ratio(citedBy.get(e.key)?.size ?? 0, n) : null,
        sentiment,
        positiveRate: ratio(sentiment.positive, list.length)
      };
    })
  };
}

export const brandOf = (s: Summary) => s.entities.find((e) => e.type === "brand")!;

/** Engines present in the data, in the fixed display order. */
export const enginesIn = (data: ScanData) => ENGINE_IDS.filter((e) => data.responses.some((r) => r.engine === e));

export interface DomainStat {
  domain: string;
  answers: number;
  share: number | null;
  ownerKey: string | null;
  pages: { url: string; title: string | null; answers: number }[];
}

/** Most-cited sites (cited links only), with their most-cited pages. */
export function topDomains(data: ScanData, limit = 15): DomainStat[] {
  const n = data.responses.length;
  const map = new Map<string, { responses: Set<string>; ownerKey: string | null; pages: Map<string, { title: string | null; responses: Set<string> }> }>();
  for (const c of data.citations) {
    if (c.kind !== "cited") continue;
    const d = map.get(c.domain) ?? { responses: new Set(), ownerKey: c.owner_key, pages: new Map() };
    d.responses.add(c.response_id);
    const page = d.pages.get(c.url) ?? { title: c.title, responses: new Set<string>() };
    page.responses.add(c.response_id);
    d.pages.set(c.url, page);
    map.set(c.domain, d);
  }
  return [...map.entries()]
    .map(([domain, d]) => ({
      domain,
      answers: d.responses.size,
      share: ratio(d.responses.size, n),
      ownerKey: d.ownerKey,
      pages: [...d.pages.entries()]
        .map(([url, p]) => ({ url, title: p.title, answers: p.responses.size }))
        .sort((a, b) => b.answers - a.answers || a.url.localeCompare(b.url))
        .slice(0, 5)
    }))
    .sort((a, b) => b.answers - a.answers || a.domain.localeCompare(b.domain))
    .slice(0, limit);
}

/** Brands the answers recommend that aren't tracked yet (Claude scoring only). */
export function otherBrands(data: ScanData, limit = 12): { name: string; answers: number }[] {
  const counts = new Map<string, { name: string; answers: number }>();
  for (const r of data.responses) {
    for (const raw of new Set(r.other_brands ?? [])) {
      const key = raw.toLowerCase();
      const entry = counts.get(key) ?? { name: raw, answers: 0 };
      entry.answers++;
      counts.set(key, entry);
    }
  }
  return [...counts.values()].sort((a, b) => b.answers - a.answers || a.name.localeCompare(b.name)).slice(0, limit);
}

/** How much the answers searched the web, and the most common searches. */
export function searchStats(responses: ResponseRow[], examples = 5) {
  const counts = new Map<string, { text: string; count: number }>();
  let total = 0;
  let withSearch = 0;
  for (const r of responses) {
    const queries = (r.search_queries ?? []).filter((q) => typeof q === "string" && q.trim());
    total += queries.length;
    if (queries.length) withSearch++;
    for (const q of queries) {
      const text = q.trim().replace(/\s+/g, " ").slice(0, 160);
      const entry = counts.get(text.toLowerCase()) ?? { text, count: 0 };
      entry.count++;
      counts.set(text.toLowerCase(), entry);
    }
  }
  return {
    total,
    withSearch,
    perAnswer: ratio(total, responses.length),
    top: [...counts.values()].sort((a, b) => b.count - a.count || a.text.localeCompare(b.text)).slice(0, examples)
  };
}

export interface PromptRow {
  promptId: string;
  brand: EntitySummary;
  /** Brand result per engine (absent when that engine has no answer). */
  cells: Partial<Record<EngineId, { n: number; mentions: number; avgRank: number | null }>>;
  /** The tracked entity mentioned most often for this prompt. */
  leader: EntitySummary | null;
}

export function byPrompt(data: ScanData, entities: Entity[]): PromptRow[] {
  const ids = [...new Set(data.responses.map((r) => r.prompt_id))];
  return ids.map((promptId) => {
    const pd = subset(data, (r) => r.prompt_id === promptId);
    const summary = summarize(pd, entities);
    const cells: PromptRow["cells"] = {};
    for (const engine of enginesIn(pd)) {
      const b = brandOf(summarize(subset(pd, (r) => r.engine === engine), entities));
      cells[engine] = { n: pd.responses.filter((r) => r.engine === engine).length, mentions: b.mentions, avgRank: b.avgRank };
    }
    const leader = [...summary.entities].sort((a, b) => b.mentions - a.mentions || (a.avgRank ?? 99) - (b.avgRank ?? 99))[0] ?? null;
    return { promptId, brand: brandOf(summary), cells, leader: leader && leader.mentions > 0 ? leader : null };
  });
}

/**
 * Both scans cut down to the prompt × engine pairs they share, so a comparison
 * isn't moved by prompts or engines that were added or switched off in between.
 */
export function shared(current: ScanData, previous: ScanData): { current: ScanData; previous: ScanData; partial: boolean } {
  const pair = (r: ResponseRow) => `${r.prompt_id}|${r.engine}`;
  const before = new Set(previous.responses.map(pair));
  const now = new Set(current.responses.map(pair));
  const c = subset(current, (r) => before.has(pair(r)));
  const p = subset(previous, (r) => now.has(pair(r)));
  return { current: c, previous: p, partial: c.responses.length < current.responses.length || p.responses.length < previous.responses.length };
}

/** Brand visibility per prompt (answers that mention the brand / answers). */
export function promptVisibility(data: ScanData): Map<string, { n: number; mentions: number }> {
  const brandHits = new Set(data.mentions.filter((m) => m.entity_key === "brand" && m.mentioned).map((m) => m.response_id));
  const out = new Map<string, { n: number; mentions: number }>();
  for (const r of data.responses) {
    const v = out.get(r.prompt_id) ?? { n: 0, mentions: 0 };
    v.n++;
    if (brandHits.has(r.id)) v.mentions++;
    out.set(r.prompt_id, v);
  }
  return out;
}
