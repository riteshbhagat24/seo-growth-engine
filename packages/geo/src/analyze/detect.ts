// Rule-based answer scoring: free, instant and deterministic. Used on its own
// when no Anthropic key is set, and as the fallback otherwise.
import type { Entity } from "../types";
import { dedupe } from "../util";

/** Longest text scored; AI answers are far shorter, so this only bounds hostile input. */
const MAX_TEXT = 40_000;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function termsFor(entity: Pick<Entity, "name" | "aliases" | "domain">): string[] {
  const terms = [entity.name, ...(entity.aliases ?? [])];
  if (entity.domain) terms.push(entity.domain);
  return dedupe(terms)
    .filter((t) => t.length >= 2)
    .sort((a, b) => b.length - a.length);
}

/** Case-insensitive whole-word match on the name, aliases and domain. */
export function matcherFor(entity: Pick<Entity, "name" | "aliases" | "domain">): RegExp | null {
  const terms = termsFor(entity);
  if (!terms.length) return null;
  const alternatives = terms.map((t) => escapeRe(t).replace(/\s+/g, "\\s+")).join("|");
  return new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alternatives})(?![\\p{L}\\p{N}_])`, "iu");
}

type ItemKind = "numbered" | "heading" | "bullet" | "bold";
const ITEM_PATTERNS: { kind: ItemKind; re: RegExp }[] = [
  { kind: "numbered", re: /^(\s*)\d{1,2}[.)]\s+(.+)$/ },
  { kind: "heading", re: /^(\s{0,3})#{2,4}\s+(?:\d{1,2}[.)]\s*)?(.+)$/ },
  { kind: "bullet", re: /^(\s*)[-*•]\s+(.+)$/ },
  { kind: "bold", re: /^(\s{0,3})(\*\*[^*]{2,80}\*\*.*)$/ }
];

/** The part of a list item that names the option, not its description. */
function itemHead(body: string, kind: ItemKind): string {
  const text = body.trim();
  if (kind === "heading") return text.replace(/[*_`]/g, "");
  const bold = /^\*\*([^*]{1,120})\*\*/.exec(text);
  if (bold) return bold[1]!;
  return (text.split(/\s[–—-]\s|:\s|\s\|\s/)[0] ?? "").slice(0, 80);
}

/** Top-level list items. Nested (indented) bullets are details of an item, so they are skipped. */
export function listItems(text: string): { kind: ItemKind; head: string }[] {
  const items: { kind: ItemKind; head: string }[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.length > 2000) continue;
    for (const { kind, re } of ITEM_PATTERNS) {
      const m = re.exec(line);
      if (!m) continue;
      if (m[1]!.replace(/\t/g, "    ").length > 1) break;
      items.push({ kind, head: itemHead(m[2]!, kind) });
      break;
    }
  }
  return items;
}

const KIND_PREFERENCE: ItemKind[] = ["numbered", "heading", "bold", "bullet"];

/**
 * Rank = position in the answer's main list of options: the item kind whose heads
 * name the most tracked entities. Every item in it counts, including untracked ones.
 */
export function rankEntities(text: string, entities: Entity[]): Map<string, number> {
  const items = listItems(text);
  const matchers = entities.map((e) => [e.key, matcherFor(e)] as const);
  const kinds = KIND_PREFERENCE.map((kind) => {
    const ofKind = items.filter((i) => i.kind === kind);
    const hits = ofKind.filter((i) => matchers.some(([, re]) => re?.test(i.head))).length;
    return { kind, items: ofKind, hits };
  }).filter((k) => k.hits > 0);
  const ranks = new Map<string, number>();
  if (!kinds.length) return ranks;
  const main = kinds.reduce((best, k) => (k.hits > best.hits ? k : best));
  if (main.items.length < 2) return ranks;
  main.items.forEach((item, index) => {
    for (const [key, re] of matchers) if (!ranks.has(key) && re?.test(item.head)) ranks.set(key, index + 1);
  });
  return ranks;
}

const POSITIVE = [
  "best", "top", "excellent", "great", "leading", "leader", "powerful", "intuitive", "easy", "easiest",
  "recommended", "recommend", "strong", "reliable", "affordable", "stands out", "standout", "ideal",
  "favorite", "favourite", "robust", "flexible", "praised", "rate highly", "rated highly", "highly rated",
  "excellent value", "good value", "love", "impressive", "well-suited", "well suited", "trusted", "popular",
  "award-winning", "experienced", "proven", "transparent"
];
const NEGATIVE = [
  "expensive", "pricey", "overpriced", "limited", "lacks", "lacking", "complex", "complicated",
  "steep learning curve", "learning curve", "clunky", "slow", "outdated", "poor", "weak", "issues",
  "complaints", "complain", "downside", "drawback", "buggy", "difficult", "frustrating", "cluttered",
  "not ideal", "missing", "unreliable", "confusing", "avoid", "mixed reviews"
];
const wordRe = (words: string[]) => new RegExp(`\\b(?:${words.map(escapeRe).join("|")})\\b`, "gi");
const POSITIVE_RE = wordRe(POSITIVE);
const NEGATIVE_RE = wordRe(NEGATIVE);
const CONTRAST_RE = /\b(?:but|however|though|although|yet)\b/i;

const scoreClause = (text: string) => (text.match(POSITIVE_RE)?.length ?? 0) - (text.match(NEGATIVE_RE)?.length ?? 0);

/** Positive minus negative words; the clause after "but" counts double. */
export function scoreSentence(sentence: string): number {
  const m = CONTRAST_RE.exec(sentence);
  if (!m) return scoreClause(sentence);
  return scoreClause(sentence.slice(0, m.index)) + 2 * scoreClause(sentence.slice(m.index));
}

/** Sentences with Markdown links, bold markers, [n] markers and list prefixes removed. */
export function sentencesOf(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) =>
      s
        .replace(/\[([^[\]]*)\]\([^()]*\)/g, "$1")
        .replace(/\*\*|__/g, "")
        .replace(/\s*\[\d{1,3}\]/g, "")
        .replace(/^[\s#>*\-•\d.):]+/, "")
        .trim()
    )
    .filter(Boolean);
}

export interface EntityScore {
  mentioned: boolean;
  rank: number | null;
  sentiment: "positive" | "neutral" | "negative" | null;
  evidence: string | null;
}

export function detectEntities(answer: string, entities: Entity[]): Map<string, EntityScore> {
  const text = (answer ?? "").slice(0, MAX_TEXT);
  const sentences = sentencesOf(text);
  const ranks = rankEntities(text, entities);
  const result = new Map<string, EntityScore>();
  for (const entity of entities) {
    const re = matcherFor(entity);
    const own = re ? sentences.filter((s) => re.test(s)) : [];
    const mentioned = own.length > 0;
    let sentiment: EntityScore["sentiment"] = null;
    if (mentioned) {
      const score = own.reduce((sum, s) => sum + scoreSentence(s), 0);
      sentiment = score > 0 ? "positive" : score < 0 ? "negative" : "neutral";
    }
    result.set(entity.key, {
      mentioned,
      rank: mentioned ? (ranks.get(entity.key) ?? null) : null,
      sentiment,
      evidence: mentioned ? own[0]!.slice(0, 240) : null
    });
  }
  return result;
}
