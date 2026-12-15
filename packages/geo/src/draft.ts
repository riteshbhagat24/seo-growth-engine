// Content check: scores a draft for how easily AI engines can find, quote and
// cite it. Plain rules (free, instant, repeatable), pure and free of server
// imports so the browser can run them as you type (import "@sge/geo/draft").
// Every pattern here is bounded or linear: drafts are untrusted text of up to
// 100,000 characters.
import { termsFor } from "./analyze/detect";
import { domainMatches, domainOf } from "./util";

export const MAX_DRAFT = 100_000;

const WORD_RE = /[\p{L}\p{N}]+(?:['’.,-][\p{L}\p{N}]+)*/gu;
export const countWords = (text: string): number => (String(text ?? "").match(WORD_RE) ?? []).length;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const STOPWORDS = new Set(
  `a an and are as at be been being best better but by can could do does doing for from get
  good great has have how i if in into is it its it's me my of on or our should so some than that the their them
  then there these they this those to top use using vs versus was we what when where which who why will with would
  you your yours really most more much very easiest easy need needs want wants way ways any all one find tool's
  recommend recommended recommends which's whats what's`.split(/\s+/)
);

/** Rough singular form, so "agencies" matches "agency" and "tools" matches "tool". */
export function stem(word: string): string {
  let w = word.toLowerCase().replace(/['’]s$/, "");
  if (w.length > 4 && w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && /(?:ses|xes|ches|shes)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !/(?:ss|us|is)$/.test(w)) w = w.slice(0, -1);
  return w;
}

const tokens = (text: string) => String(text ?? "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
// Hyphenated words stay whole ("20-person", "all-in-one"), so they're matched as written.
const compounds = (text: string) => String(text ?? "").toLowerCase().match(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu) ?? [];
const stemsOf = (text: string) => new Set([...tokens(text), ...compounds(text)].map(stem));

export interface Term {
  term: string;
  stem: string;
}

/** The words of a question that a page answering it should contain. */
export function keyTerms(text: string): Term[] {
  const seen = new Set<string>();
  const out: Term[] = [];
  for (const t of compounds(text)) {
    if (t.length < 3 || /\d/.test(t) || STOPWORDS.has(t)) continue;
    const s = stem(t);
    if (seen.has(s)) continue;
    seen.add(s);
    out.push({ term: t, stem: s });
  }
  return out;
}

function coverage(terms: Term[], stems: Set<string>) {
  if (!terms.length) return { share: 1, found: [] as string[], missing: [] as string[] };
  const found = terms.filter((t) => stems.has(t.stem)).map((t) => t.term);
  const missing = terms.filter((t) => !stems.has(t.stem)).map((t) => t.term);
  return { share: found.length / terms.length, found, missing };
}

/** Strip inline Markdown: links keep their label, bare URLs go. */
function inlinePlain(text: string): string {
  return String(text)
    .replace(/!\[([^[\]\n]{0,500})\]\([^()\n]{0,2000}\)/g, "$1")
    .replace(/\[([^[\]\n]{0,500})\]\([^()\n]{0,2000}\)/g, "$1")
    .replace(/<?https?:\/\/[^\s)>\]]+>?/g, " ")
    .replace(/`([^`\n]{0,500})`/g, "$1")
    .replace(/(\*\*|__)(?=\S)([^\n]{1,300}?)\1/g, "$2")
    .replace(/(^|[\s(])[*_]([^\s*_](?:[^*_\n]{0,300}[^\s*_])?)[*_](?=[\s).,;:!?]|$)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

const QUESTION_START = /^(?:what|what's|how|why|which|who|when|where|is|are|can|could|does|do|did|should|will|would|isn't|aren't)\b/i;
const isQuestion = (text: string) => /\?\s*$/.test(text) || QUESTION_START.test(text);
const FAQ_RE = /\b(?:faqs?|frequently asked|common questions|questions and answers|q\s*&\s*a)\b/i;
const SOURCES_RE = /^(?:sources?|references?|further reading|citations?|data sources?|methodology)\b/i;

export interface Block {
  kind: "heading" | "para" | "item" | "row" | "table-sep" | "meta";
  text?: string;
  level?: number;
  indented?: boolean;
  plain?: boolean;
  bold?: boolean;
}

/** Lines longer than this are only ever paragraph text (keeps the line patterns cheap). */
const MAX_STRUCTURED_LINE = 2_000;

/** Blocks in document order: headings, paragraphs, list items and table rows. */
export function parseDraft(text: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let inCode = false;
  const flush = () => {
    if (!para.length) return;
    const joined = inlinePlain(para.join(" "));
    para = [];
    if (!joined) return;
    // Plain-text drafts lose their "#": a short standalone line without end punctuation, or a short
    // question on its own line, reads as a heading.
    const words = countWords(joined);
    if (/^(?:last\s+)?(?:updated|published|reviewed|revised)\b/i.test(joined) && words <= 14) {
      blocks.push({ kind: "meta", text: joined });
    } else if (blocks.length && words <= 12 && (!/[.!,;:]$/.test(joined) || /\?$/.test(joined)) && !/^[-–—]/.test(joined)) {
      blocks.push({ kind: "heading", text: joined, plain: true });
    } else if (!blocks.length && words <= 14 && !/[.!,;:]$/.test(joined)) {
      blocks.push({ kind: "heading", text: joined, plain: true });
    } else {
      blocks.push({ kind: "para", text: joined });
    }
  };
  for (const raw of String(text ?? "")
    .slice(0, MAX_DRAFT)
    .replace(/\r\n?/g, "\n")
    .split("\n")) {
    const line = raw.trimEnd();
    if (/^\s*(?:```|~~~)/.test(line)) {
      flush();
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    if (!line.trim()) {
      flush();
      continue;
    }
    if (line.length <= MAX_STRUCTURED_LINE) {
      let m = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(line);
      if (m) {
        flush();
        const body = m[2]!.replace(/\s#+$/, "").trim();
        if (body) blocks.push({ kind: "heading", text: inlinePlain(body), level: m[1]!.length });
        continue;
      }
      if (/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line)) {
        flush();
        blocks.push({ kind: "table-sep" });
        continue;
      }
      if ((line.match(/\|/g)?.length ?? 0) >= 2) {
        flush();
        blocks.push({ kind: "row", text: inlinePlain(line.replace(/\|/g, " ")) });
        continue;
      }
      m = /^\s*(?:[-*+•]|\d{1,3}[.)])\s+(.+)$/.exec(line);
      if (m) {
        flush();
        blocks.push({ kind: "item", text: inlinePlain(m[1]!), indented: /^\s{2,}/.test(line) });
        continue;
      }
      m = /^\s*(?:\*\*|__)([^*_]{2,120})(?:\*\*|__):?\s*$/.exec(line);
      if (m) {
        flush();
        blocks.push({ kind: "heading", text: inlinePlain(m[1]!), bold: true });
        continue;
      }
    }
    para.push(line.trim());
  }
  flush();
  return blocks;
}

function sentencesOf(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+(?=["'“(\p{Lu}\p{N}])/u)
    .map((s) => s.trim())
    .filter(Boolean);
}

export interface DraftEntity {
  name: string;
  aliases?: string[];
  domain?: string | null;
}

function entityMatcher(entity: DraftEntity) {
  const terms = termsFor({ name: entity.name, aliases: entity.aliases ?? [], domain: entity.domain ?? null });
  if (!terms.length) return null;
  const alts = terms.map((t) => escapeRe(t).replace(/\s+/g, "\\s+")).join("|");
  return { terms, re: new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alts})(?![\\p{L}\\p{N}_])`, "giu") };
}

function countMatches(matcher: ReturnType<typeof entityMatcher>, text: string) {
  if (!matcher) return { total: 0, byTerm: {} as Record<string, number> };
  const byTerm: Record<string, number> = {};
  let total = 0;
  for (const m of text.matchAll(matcher.re)) {
    const said = m[0].replace(/\s+/g, " ").toLowerCase();
    const term = matcher.terms.find((t) => t.toLowerCase() === said) ?? m[0];
    byTerm[term] = (byTerm[term] ?? 0) + 1;
    total++;
  }
  return { total, byTerm };
}

function phraseIn(phrase: string, text: string): boolean {
  const p = String(phrase ?? "").trim().slice(0, 60);
  if (!p) return false;
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRe(p).replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}_])`, "iu").test(text);
}

function linksIn(text: string): string[] {
  const urls = new Set<string>();
  for (const m of String(text).matchAll(/\]\((https?:\/\/[^\s)]+)\)/g)) urls.add(m[1]!);
  for (const m of String(text).matchAll(/(?<![(\w])https?:\/\/[^\s)<>\]"']+/g)) urls.add(m[0].replace(/[.,;:!?]+$/, ""));
  return [...urls];
}

const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const UPDATED_RE = new RegExp(
  `\\b(?:last\\s+)?(?:updated|reviewed|revised|refreshed)\\b[^\\n]{0,30}?(\\d{4}-\\d{2}-\\d{2}|\\d{1,2}\\s+${MONTH}[a-z]{0,6},?\\s+\\d{4}|${MONTH}[a-z]{0,6}\\s+\\d{1,2},?\\s+\\d{4}|${MONTH}[a-z]{0,6}\\s+\\d{4}|\\d{1,2}/\\d{1,2}/\\d{2,4}|\\d{4})`,
  "i"
);
const NUMBER_RE = /(?:[$€£₹]\s?|\b(?:rs|inr|usd|aed)\.?\s?)?\b\d+(?:[.,]\d+)*(?:\s?(?:%|percent\b|x\b|k\b|million\b|billion\b|lakh\b|crore\b))?/gi;

function numbersIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(NUMBER_RE)) {
    const s = m[0].trim();
    if (/^(?:19|20)\d{2}$/.test(s)) continue; // a year on its own is a date, not a figure
    out.push(s);
  }
  return out;
}

const COMPARISON_RE = /\b(?:vs\.?|versus|alternatives?|compare|comparison|compared|better than)(?!\w)/i;
const BALANCE_RE =
  /\b(?:pros|cons|strengths?|weaknesses|trade-?offs?|downsides?|drawbacks?|best (?:for|if|when)|better (?:fit|choice|option) (?:for|if|when)|choose \S{1,40}(?: \S{1,40}){0,3} if|where \S{1,40}(?: \S{1,40}){0,3} (?:wins|shines|is stronger)|if you need)\b/i;
const FLUFF_RE =
  /^(?:in today'?s|in this (?:article|post|guide|blog)|have you ever|welcome to|when it comes to|are you looking|if you'?re looking|look no further|imagine|we all know|it'?s no secret|in the (?:modern|fast-paced|ever-changing))/i;

export type CheckStatus = "pass" | "warn" | "fail" | "skip";
const STATUS_POINTS: Record<CheckStatus, number> = { pass: 1, warn: 0.5, fail: 0, skip: 0 };
export const STATUS_LABEL: Record<CheckStatus, string> = { pass: "Pass", warn: "Needs work", fail: "Missing", skip: "Not checked" };

export function bandFor(score: number): string {
  if (score >= 80) return "Ready to publish";
  if (score >= 60) return "Almost there";
  if (score >= 40) return "Needs work";
  return "Early draft";
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const quoteList = (list: string[], max = 6) => list.slice(0, max).map((x) => `"${x}"`).join(", ") + (list.length > max ? ` and ${list.length - max} more` : "");
const fmt = (n: number) => n.toLocaleString("en-US");

export interface DraftCheck {
  id: string;
  label: string;
  weight: number;
  status: CheckStatus;
  statusLabel: string;
  points: number;
  found: string;
  why: string;
  fix: string;
}

export interface DraftFact {
  id: string;
  category?: string;
  fact: string;
  keywords: string[];
}

export interface DraftResult {
  score: number;
  band: string;
  wordCount: number;
  checks: DraftCheck[];
  facts: { total: number; included: { id: string; fact: string; matched: string[] }[]; missing: { id: string; fact: string }[] };
  stats: { words: number; headings: number; questionHeadings: number; paragraphs: number; listItems: number; links: number };
}

export interface DraftInput {
  title?: string;
  text?: string;
  targetPrompt?: string;
  promptStage?: string | null;
}

export interface DraftContext {
  brand: DraftEntity;
  competitors?: DraftEntity[];
  facts?: DraftFact[];
  /** The current year (passed in so results are repeatable). */
  year: number;
}

/** Score a draft. Pure apart from its inputs. */
export function analyzeDraft({ title = "", text = "", targetPrompt = "", promptStage = "" }: DraftInput, ctx: DraftContext): DraftResult {
  const year = ctx.year;
  const brand = ctx.brand;
  const competitors = ctx.competitors ?? [];
  const facts = ctx.facts ?? [];
  const question = String(targetPrompt ?? "").trim().slice(0, 500);
  const body = String(text ?? "").slice(0, MAX_DRAFT);
  const heading = String(title ?? "").slice(0, 200);
  const blocks = parseDraft(body);
  const headings = blocks.filter((b) => b.kind === "heading");
  const paras = blocks.filter((b) => b.kind === "para");
  const items = blocks.filter((b) => b.kind === "item");
  const rows = blocks.filter((b) => b.kind === "row");
  const plain = blocks
    .filter((b) => b.text)
    .map((b) => b.text)
    .join("\n");
  const everything = `${heading}\n${plain}`;
  const words = countWords(plain);
  const docStems = stemsOf(everything);

  // The opening: the first ~100 words of body text, headings left out.
  const leadParts: string[] = [];
  let leadWords = 0;
  for (const b of blocks) {
    if (leadWords >= 100) break;
    if (b.kind !== "para" && b.kind !== "item") continue;
    leadParts.push(b.text!);
    leadWords += countWords(b.text!);
  }
  const lead = (leadParts.join(" ").match(WORD_RE) ?? []).slice(0, 100).join(" ");
  const leadFull = leadParts.join(" ");

  const checks: DraftCheck[] = [];
  const add = (c: Omit<DraftCheck, "statusLabel" | "points"> & { points?: number }) =>
    checks.push({ ...c, statusLabel: STATUS_LABEL[c.status], points: c.points ?? STATUS_POINTS[c.status] });

  /* 1. Answers the question up front */
  {
    const asked = question || heading;
    const terms = keyTerms(asked);
    const cov = coverage(terms, stemsOf(lead));
    const leadSentences = sentencesOf(leadFull);
    const declarative = leadSentences.some((s) => /[.!:]$/.test(s) && countWords(s) <= 40 && !/\?$/.test(s));
    const fluff = FLUFF_RE.test(leadSentences[0] ?? "");
    let status: CheckStatus = "fail";
    if (cov.share >= 0.5 && declarative && !fluff) status = "pass";
    else if (leadWords && ((cov.share >= 0.25 && declarative) || (cov.share >= 0.5 && fluff))) status = "warn";
    let found: string;
    if (!leadWords) found = "There is no body text yet.";
    else if (status === "pass") found = terms.length ? `The opening covers ${cov.found.length} of ${terms.length} key terms and makes a direct statement.` : "The opening makes a direct statement.";
    else if (fluff) found = "The opening sets the scene before it answers anything.";
    else if (!declarative) found = "The opening has no short, direct statement.";
    else found = `The opening text (first 100 words, headings left out) covers only ${cov.found.length} of ${terms.length} key terms. Missing: ${quoteList(cov.missing)}.`;
    add({
      id: "answer-first",
      label: "Answers the question up front",
      weight: 14,
      status,
      found,
      why: "AI engines often lift a page’s opening lines as the answer.",
      fix: asked
        ? `Open with one or two plain sentences that answer "${asked.slice(0, 140)}" directly, then add detail.`
        : "Open with one or two plain sentences that answer the main question directly, then add detail."
    });
  }

  /* 2. Names the brand */
  {
    const matcher = entityMatcher(brand);
    const all = countMatches(matcher, everything);
    const inLead = matcher ? countMatches(matcher, `${heading}\n${lead}`).total > 0 : false;
    const name = brand.name || "your brand";
    const status: CheckStatus = all.total >= 2 && inLead ? "pass" : all.total >= 1 ? "warn" : "fail";
    const others = Object.entries(all.byTerm)
      .filter(([t]) => t !== brand.name)
      .map(([t, n]) => `"${t}" ${plural(n, "time")}`);
    const mainCount = all.byTerm[brand.name] ?? 0;
    let found: string;
    if (status === "fail") found = `Doesn't name ${name}${brand.aliases?.length ? ` or its other names (${brand.aliases.join(", ")})` : ""}.`;
    else {
      found = `Names ${name} ${plural(mainCount, "time")}${others.length ? ` (also ${others.join(", ")})` : ""}`;
      found += inLead ? ", including in the title or opening." : ", but not in the title or opening.";
    }
    add({
      id: "brand",
      label: `Names ${name}`,
      weight: 10,
      status,
      found,
      why: "An engine can only recommend you if the page ties its claims to your name.",
      fix: `Name ${name} in the opening paragraph and again where you describe services, pricing or results.`
    });
  }

  /* 3. Question-style headings */
  {
    const questions = headings.filter((h) => isQuestion(h.text!));
    const status: CheckStatus = questions.length >= 2 ? "pass" : headings.length >= 2 || questions.length === 1 ? "warn" : "fail";
    let found = "No section headings.";
    if (headings.length === 1) found = `One heading, ${questions.length ? "" : "not "}phrased as a question.`;
    else if (headings.length) found = `${questions.length} of ${headings.length} headings ${questions.length === 1 ? "is a question" : "are questions"}.`;
    add({
      id: "question-headings",
      label: "Question-style headings",
      weight: 8,
      status,
      found,
      why: "People ask AI assistants questions. Headings phrased the same way are easy to match.",
      fix: headings.length
        ? 'Rephrase key section headings as the questions buyers ask, like "How much does it cost?"'
        : "Break the draft into sections with headings, phrased as the questions buyers ask."
    });
  }

  /* 4. Lists or tables */
  {
    let lists = 0;
    blocks.forEach((b, i) => {
      if (b.kind === "item" && !b.indented && blocks[i - 1]?.kind !== "item") lists++;
    });
    const hasTable = rows.length >= 3 || (rows.length >= 2 && blocks.some((b) => b.kind === "table-sep"));
    const status: CheckStatus = hasTable || items.length >= 3 ? "pass" : items.length ? "warn" : "fail";
    const parts: string[] = [];
    if (lists) parts.push(`${plural(lists, "list")} with ${plural(items.length, "item")}`);
    if (hasTable) parts.push(`a table with ${plural(Math.max(0, rows.length - 1), "row")}`);
    add({
      id: "structure",
      label: "Lists or tables",
      weight: 8,
      status,
      found: parts.length ? `Has ${parts.join(" and ")}.` : "No lists or tables.",
      why: "Engines lift steps, options and comparisons from lists and tables more readily than from long prose.",
      fix: "Put options, steps or comparisons in a bulleted list or a table."
    });
  }

  /* 5. FAQ section */
  {
    const faqIndex = blocks.findIndex((b) => b.kind === "heading" && FAQ_RE.test(b.text!));
    const after = faqIndex >= 0 ? blocks.slice(faqIndex + 1) : [];
    const faqQuestions = after.filter((b) => (b.kind === "heading" || b.kind === "item" || b.kind === "para") && /\?\s*$/.test(b.text!.split(/(?<=\?)\s/)[0] ?? "")).length;
    const questionHeadings = headings.filter((h) => isQuestion(h.text!)).length;
    let status: CheckStatus = "fail";
    let found = "No FAQ section.";
    if (faqIndex >= 0 && faqQuestions >= 2) {
      status = "pass";
      found = `FAQ section with ${plural(faqQuestions, "question")}.`;
    } else if (faqIndex >= 0) {
      status = "warn";
      found = `There is an FAQ heading but only ${plural(faqQuestions, "question")} under it.`;
    } else if (questionHeadings >= 3) {
      status = "warn";
      found = `No FAQ heading, though ${questionHeadings} headings are questions.`;
    }
    add({
      id: "faq",
      label: "FAQ section",
      weight: 7,
      status,
      found,
      why: "Short question-and-answer pairs match how people phrase prompts and are easy to quote.",
      fix: "Add an FAQ near the end with 3–6 real buyer questions, each answered in two or three sentences."
    });
  }

  /* 6. Specific numbers and facts */
  {
    const nums = numbersIn(plain);
    const target = Math.max(3, Math.ceil(words / 200));
    const status: CheckStatus = nums.length >= target ? "pass" : nums.length ? "warn" : "fail";
    add({
      id: "numbers",
      label: "Specific numbers and facts",
      weight: 9,
      status,
      found: nums.length
        ? `${plural(nums.length, "specific figure")}${status === "warn" ? ` (aim for ${target} or more at this length)` : ""}, like ${quoteList([...new Set(nums)], 3)}.`
        : "No specific figures such as prices, percentages or counts.",
      why: "Concrete figures give engines something to quote and make claims more credible.",
      fix: "Back up claims with numbers: prices, time saved, team sizes, ratings or dates."
    });
  }

  /* 7. Sources or links */
  {
    const links = linksIn(body);
    const external = links.filter((u) => !brand.domain || !domainMatches(domainOf(u), brand.domain));
    const sourcesHeading = headings.some((h) => SOURCES_RE.test(h.text!));
    const attribution = /\baccording to\b|\bsource:|\b(?:survey|study|report) (?:by|from)\b/i.test(plain);
    const status: CheckStatus = external.length >= 2 || (sourcesHeading && links.length >= 1) ? "pass" : links.length || attribution ? "warn" : "fail";
    let found = "No links, no Sources section and no attributions such as “according to …”.";
    if (links.length) found = `${plural(links.length, "link")}, ${external.length} to other sites${sourcesHeading ? ", plus a sources section" : ""}.`;
    else if (attribution) found = "Names a source in the text but doesn’t link to it.";
    add({
      id: "sources",
      label: "Sources or links",
      weight: 8,
      status,
      found,
      why: "Pages that point to evidence look more trustworthy, so engines are more likely to cite them.",
      fix: "Link to the sources behind your claims (studies, docs, independent reviews), or add a short Sources list."
    });
  }

  /* 8. Freshness */
  {
    const updated = UPDATED_RE.exec(everything);
    const updatedYear = updated ? Number((/(?:19|20)\d{2}/.exec(updated[1]!) ?? [])[0]) || null : null;
    const years = [...everything.matchAll(/\b(?:19|20)\d{2}\b/g)].map((m) => Number(m[0])).filter((y) => y <= year + 1);
    const latest = years.length ? Math.max(...years) : null;
    let status: CheckStatus = "fail";
    let found = 'No year or "last updated" date.';
    if ((updated && (!updatedYear || updatedYear >= year - 1)) || (latest && latest >= year)) {
      status = "pass";
      found = updated ? `Has an "updated" date (${updated[1]}).` : `Mentions ${latest}.`;
    } else if (updated || latest) {
      status = "warn";
      found = `The latest date mentioned is ${updatedYear ?? latest}.`;
    }
    add({
      id: "freshness",
      label: "Shows it’s current",
      weight: 6,
      status,
      found,
      why: 'Engines favour current information, especially for prices, services and "best of" lists.',
      fix: `Add a "Last updated" date near the top and make sure prices and details reflect ${year}.`
    });
  }

  /* 9. Length */
  {
    let status: CheckStatus = "pass";
    let points = 1;
    let found = `${fmt(words)} words, within the 600–2,500 range.`;
    if (words < 600) {
      status = words ? "warn" : "fail";
      points = words >= 300 ? 0.5 : words >= 150 ? 0.25 : 0;
      found = `${fmt(words)} words: on the short side.`;
    } else if (words > 2500) {
      status = "warn";
      points = words <= 4000 ? 0.6 : 0.3;
      found = `${fmt(words)} words: long enough that key points may get lost.`;
    }
    add({
      id: "length",
      label: "Length",
      weight: 7,
      status,
      points,
      found,
      why: "Roughly 600–2,500 words is enough to answer fully without burying the answer.",
      fix: words < 600 ? "Add the detail a buyer needs: examples, pricing, steps and an FAQ." : "Trim repetition, or split the page into focused pages that each answer one question."
    });
  }

  /* 10. Short paragraphs and sentences */
  {
    const sentences = paras.flatMap((p) => sentencesOf(p.text!));
    const lengths = sentences.map(countWords);
    const avg = lengths.length ? lengths.reduce((a, b) => a + b, 0) / lengths.length : 0;
    const longSentences = lengths.filter((n) => n > 30).length;
    const longParas = paras.filter((p) => countWords(p.text!) > 100).length;
    const issues = [avg > 22, lengths.length > 0 && longSentences / lengths.length > 0.15, paras.length > 0 && longParas / paras.length > 0.1].filter(Boolean).length;
    let status: CheckStatus = "pass";
    let points = 1;
    if (!sentences.length) {
      status = words ? "warn" : "fail";
      points = 0;
    } else if (issues) {
      status = "warn";
      points = issues === 1 ? 0.5 : 0.25;
    }
    add({
      id: "readability",
      label: "Short paragraphs and sentences",
      weight: 7,
      status,
      points,
      found: sentences.length
        ? `Average sentence ${Math.round(avg)} words; ${plural(longSentences, "sentence")} over 30 words; ${longParas} of ${plural(paras.length, "paragraph")} over 100 words.`
        : "No paragraphs to measure.",
      why: "Short, self-contained paragraphs can be quoted on their own without losing meaning.",
      fix: "Keep paragraphs to 2–4 sentences and split sentences longer than about 30 words."
    });
  }

  /* 11. Covers the target prompt's key terms */
  {
    const why = "Pages that use the words people ask with are easier to match to the question.";
    if (!question) {
      add({ id: "prompt-terms", label: "Covers the prompt’s key terms", weight: 8, status: "skip", found: "Pick a target prompt to check this.", why, fix: "" });
    } else {
      const terms = keyTerms(question);
      const cov = coverage(terms, docStems);
      const status: CheckStatus = cov.share >= 0.8 ? "pass" : cov.share >= 0.5 ? "warn" : "fail";
      add({
        id: "prompt-terms",
        label: "Covers the prompt’s key terms",
        weight: 8,
        status,
        found: terms.length
          ? `Covers ${cov.found.length} of ${plural(terms.length, "key term")}.${cov.missing.length ? ` Missing: ${quoteList(cov.missing)}.` : ""}`
          : "The prompt has no distinctive terms to look for.",
        why,
        fix: "Work the missing terms into headings and the opening where they fit naturally."
      });
    }
  }

  /* 12. Fair comparison (comparison prompts only) */
  {
    const isComparison = /^comparison$/i.test(promptStage ?? "") || COMPARISON_RE.test(question);
    if (!isComparison) {
      add({
        id: "comparison",
        label: "Fair comparison",
        weight: 8,
        status: "skip",
        found: "Only checked when the target prompt asks for a comparison.",
        why: "Comparison answers draw on pages that cover every option fairly.",
        fix: ""
      });
    } else {
      const matchers = competitors.map((c) => ({ c, m: entityMatcher(c) }));
      const named = matchers.filter(({ m }) => countMatches(m, everything).total > 0).map(({ c }) => c.name);
      const asked = matchers.filter(({ m }) => m && countMatches(m, question).total > 0).map(({ c }) => c.name);
      const missingAsked = asked.filter((n) => !named.includes(n));
      const hasTable = rows.length >= 2;
      const balanced = hasTable || BALANCE_RE.test(plain);
      let status: CheckStatus = "fail";
      let found = competitors.length ? "Doesn’t name any tracked competitor." : "No competitors are tracked for this website, so there is nothing to compare against.";
      if (named.length) {
        status = !missingAsked.length && balanced ? "pass" : "warn";
        found = `Names ${named.join(", ")}`;
        if (missingAsked.length) found += `, but not ${missingAsked.join(", ")}, which the prompt asks about`;
        found += balanced ? `${hasTable ? ", with a comparison table" : ', with "best for" or pros-and-cons notes'}.` : ", but without a table or notes on when each option fits.";
      }
      add({
        id: "comparison",
        label: "Fair comparison",
        weight: 8,
        status,
        found,
        why: "Comparison answers draw on pages that cover every option fairly; one-sided pages are trusted less.",
        fix: "Name the options the question asks about, compare them in a table, and say honestly when each is the better fit."
      });
    }
  }

  /* 13. Brand facts */
  const factResults: DraftResult["facts"] = { total: facts.length, included: [], missing: [] };
  {
    for (const f of facts) {
      const keywords = (f.keywords ?? []).map((k) => String(k).trim()).filter(Boolean);
      let matched = keywords.filter((k) => phraseIn(k, everything));
      let included = matched.length > 0;
      if (!keywords.length) {
        const cov = coverage(keyTerms(f.fact), docStems);
        included = cov.share >= 0.6;
        matched = cov.found;
      }
      if (included) factResults.included.push({ id: f.id, fact: f.fact, matched });
      else factResults.missing.push({ id: f.id, fact: f.fact });
    }
    if (!facts.length) {
      add({
        id: "facts",
        label: "Brand facts",
        weight: 8,
        status: "skip",
        found: "No brand facts yet. Add them on the Brand facts page to see which ones this draft covers.",
        why: "Engines repeat the facts they can find.",
        fix: ""
      });
    } else {
      const share = factResults.included.length / facts.length;
      const status: CheckStatus = share >= 0.6 ? "pass" : factResults.included.length ? "warn" : "fail";
      add({
        id: "facts",
        label: "Brand facts",
        weight: 8,
        status,
        points: status === "warn" ? 0.25 + share * 0.5 : undefined,
        found: `Includes ${factResults.included.length} of ${plural(facts.length, "brand fact")}.`,
        why: "Engines repeat the facts they can find. Stating your key facts plainly helps answers get them right.",
        fix: "Work in the missing facts listed below where they fit naturally."
      });
    }
  }

  const scored = checks.filter((c) => c.status !== "skip");
  const weight = scored.reduce((s, c) => s + c.weight, 0);
  const raw = words && weight ? Math.round((100 * scored.reduce((s, c) => s + c.points * c.weight, 0)) / weight) : 0;
  // A short draft can tick most structural boxes, so cap it: under 150 words stays an "Early draft"
  // and under 300 words at most "Needs work".
  const score = words < 150 ? Math.min(raw, 39) : words < 300 ? Math.min(raw, 59) : raw;
  return {
    score,
    band: bandFor(score),
    wordCount: words,
    checks,
    facts: factResults,
    stats: {
      words,
      headings: headings.length,
      questionHeadings: headings.filter((h) => isQuestion(h.text!)).length,
      paragraphs: paras.length,
      listItems: items.length,
      links: linksIn(body).length
    }
  };
}
