// Content plan: the pages, pitches and listings that should win more AI
// mentions, on a calendar and a status board. Suggestions come from the latest
// scan; published items show how their linked prompt moved since.
import type { ScanData } from "./metrics";
import { promptVisibility } from "./metrics";
import type { Entity } from "./types";
import { cleanDomain, domainMatches } from "./util";

export const CONTENT_TYPES = ["article", "comparison", "faq", "listicle_pitch", "review_profile", "outreach", "other"] as const;
export type ContentType = (typeof CONTENT_TYPES)[number];
export const CONTENT_TYPE_LABELS: Record<ContentType, string> = {
  article: "Article",
  comparison: "Comparison page",
  faq: "FAQ",
  listicle_pitch: "Listicle pitch",
  review_profile: "Review profile",
  outreach: "Outreach",
  other: "Other"
};
export const CONTENT_STATUSES = ["idea", "writing", "review", "published"] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];
export const CONTENT_STATUS_LABELS: Record<ContentStatus, string> = { idea: "Idea", writing: "Writing", review: "Review", published: "Published" };

/** Prompts where the brand shows up in fewer answers than this get a page suggestion. */
export const LOW_VISIBILITY = 1 / 3;
const MAX_SITE_SUGGESTIONS = 5;
export const MAX_CONTENT_ITEMS = 500;

export class PlanInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlanInputError";
  }
}

export function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function cleanDay(value: unknown, label: string): string | null {
  const v = String(value ?? "").trim();
  if (!v) return null;
  if (!isDay(v)) throw new PlanInputError(`${label} should be a date like 2026-12-31.`);
  return v;
}

function cleanUrl(value: unknown): string {
  const v = String(value ?? "").trim();
  if (!v) return "";
  if (v.length > 2000) throw new PlanInputError("Published URL is too long.");
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    throw new PlanInputError("Published URL should be a full link starting with https://");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new PlanInputError("Published URL should start with http:// or https://");
  return url.toString();
}

export interface ContentInput {
  title?: unknown;
  type?: unknown;
  status?: unknown;
  due_date?: unknown;
  prompt_id?: unknown;
  target_site?: unknown;
  notes?: unknown;
  published_url?: unknown;
  published_on?: unknown;
  source?: unknown;
}

export interface CleanContent {
  title: string;
  type: ContentType;
  status: ContentStatus;
  due_date: string | null;
  prompt_id: string | null;
  target_site: string;
  notes: string;
  published_url: string;
  published_on: string | null;
  source: string;
}

/**
 * Validates a create or update. `existing` fills in fields the input leaves out. `today` is the UTC day
 * used as the publish date when an item becomes published without one.
 */
export function cleanItem(input: ContentInput, existing: Partial<CleanContent> | null, today: string): CleanContent {
  const pick = <K extends keyof ContentInput & keyof CleanContent>(key: K) => (input[key] !== undefined ? input[key] : existing?.[key]);
  const title = String(pick("title") ?? "")
    .trim()
    .replace(/\s+/g, " ");
  if (!title) throw new PlanInputError("Give the item a title.");
  if (title.length > 200) throw new PlanInputError("Keep the title under 200 characters.");
  const type = String(pick("type") ?? "article") as ContentType;
  if (!CONTENT_TYPES.includes(type)) throw new PlanInputError("Pick a content type.");
  const status = String(pick("status") ?? "idea") as ContentStatus;
  if (!CONTENT_STATUSES.includes(status)) throw new PlanInputError("Pick a status.");
  const dueDate = cleanDay(pick("due_date"), "Due date");
  const rawPrompt = pick("prompt_id");
  const promptId = rawPrompt === "" || rawPrompt == null ? null : String(rawPrompt);
  const siteInput = String(pick("target_site") ?? "").trim();
  const targetSite = cleanDomain(siteInput);
  if (siteInput && !/\./.test(targetSite)) throw new PlanInputError("Target site should be a domain like example.com.");
  const notes = String(pick("notes") ?? "").trim();
  if (notes.length > 5000) throw new PlanInputError("Keep notes under 5,000 characters.");
  const publishedUrl = cleanUrl(pick("published_url"));
  // The publish date only means something while the item is published.
  let publishedOn: string | null = null;
  if (status === "published") {
    const wasPublished = existing?.status === "published";
    const given = input.published_on !== undefined ? input.published_on : wasPublished ? existing?.published_on : null;
    publishedOn = cleanDay(given, "Published on") ?? today;
  }
  const source = String(pick("source") ?? "")
    .trim()
    .slice(0, 300);
  return { title, type, status, due_date: dueDate, prompt_id: promptId, target_site: targetSite, notes, published_url: publishedUrl, published_on: publishedOn, source };
}

/* ───────────── did it help? ───────────── */

export interface HistoryScan {
  scanId: string;
  date: Date | string;
  n: number;
  mentioned: number;
  visibility: number | null;
}

export interface Impact {
  before: HistoryScan | null;
  after: HistoryScan | null;
  scansSince: number;
  change: number | null;
}

/**
 * The linked prompt's visibility in the last scan before the publish day and in the latest scan after it.
 * Scans on the publish day itself are skipped: we can't tell which side of publishing they fell on.
 */
export function impactFor(item: { status: string; prompt_id: string | null; published_on: string | null }, history: HistoryScan[]): Impact | null {
  if (item.status !== "published" || !item.prompt_id || !item.published_on) return null;
  const day = (d: Date | string) => new Date(d).toISOString().slice(0, 10);
  const before = history.filter((s) => day(s.date) < item.published_on!).at(-1) ?? null;
  const afterAll = history.filter((s) => day(s.date) > item.published_on!);
  const after = afterAll.at(-1) ?? null;
  return {
    before,
    after,
    scansSince: afterAll.length,
    change: before && after && before.visibility !== null && after.visibility !== null ? after.visibility - before.visibility : null
  };
}

/* ───────────── suggestions ───────────── */

const COMPARISON_RE = /\b(?:vs\.?|versus|alternatives?|compare|comparison|compared|better than)(?!\w)/i;

/** The kind of page most likely to win a prompt, from its stage (or wording). */
export function typeForPrompt(prompt: { stage: string | null; text: string }): ContentType {
  const stage = String(prompt.stage ?? "").toLowerCase();
  if (stage === "comparison" || COMPARISON_RE.test(prompt.text ?? "")) return "comparison";
  if (stage === "brand" || stage === "consideration") return "faq";
  return "article";
}

const clip = (text: string, n: number) => (text.length > n ? `${text.slice(0, n - 1).trimEnd()}…` : text);
const pctText = (v: number | null) => `${Math.round((v ?? 0) * 100)}%`;
const listNames = (names: string[], joiner = "and") => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} ${joiner} ${names.at(-1)}`);

export interface SiteGap {
  domain: string;
  /** Answers citing it. */
  cites: number;
  /** Of those, answers naming a competitor but not the brand. */
  gap: number;
  rivals: string[];
}

/** Third-party sites cited in the scan, with how many of the citing answers name a competitor but not the brand. */
export function siteGaps(data: ScanData, entities: Entity[]): SiteGap[] {
  const names = new Map(entities.filter((e) => e.type === "competitor").map((e) => [e.key, e.name]));
  const answers = new Map<string, { brand: boolean; competitors: Set<string> }>();
  for (const m of data.mentions) {
    if (!m.mentioned) continue;
    const a = answers.get(m.response_id) ?? { brand: false, competitors: new Set<string>() };
    if (m.entity_key === "brand") a.brand = true;
    else if (names.has(m.entity_key)) a.competitors.add(m.entity_key);
    answers.set(m.response_id, a);
  }
  const sites = new Map<string, { domain: string; responses: Set<string>; gap: Set<string>; rivals: Map<string, number> }>();
  for (const c of data.citations) {
    if (c.kind !== "cited" || c.owner_key || !c.domain) continue;
    const s = sites.get(c.domain) ?? { domain: c.domain, responses: new Set<string>(), gap: new Set<string>(), rivals: new Map<string, number>() };
    if (s.responses.has(c.response_id)) continue;
    s.responses.add(c.response_id);
    const a = answers.get(c.response_id);
    if (a && !a.brand && a.competitors.size) {
      s.gap.add(c.response_id);
      for (const key of a.competitors) s.rivals.set(key, (s.rivals.get(key) ?? 0) + 1);
    }
    sites.set(c.domain, s);
  }
  return [...sites.values()].map((s) => ({
    domain: s.domain,
    cites: s.responses.size,
    gap: s.gap.size,
    rivals: [...s.rivals.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([key]) => names.get(key)!)
  }));
}

export interface Suggestion {
  key: string;
  kind: "prompt" | "site";
  title: string;
  type: ContentType;
  promptId: string | null;
  promptText: string;
  targetSite: string;
  reason: string;
}

export interface SuggestionInput {
  data: ScanData;
  entities: Entity[];
  prompts: { id: string; text: string; stage: string | null }[];
  planned: { prompt_id: string | null; target_site: string; source: string }[];
}

/** What the latest scan says to make next, minus what's already in the plan. */
export function suggestionsFor({ data, entities, prompts, planned }: SuggestionInput): Suggestion[] {
  const brand = entities.find((e) => e.type === "brand")?.name ?? "Your brand";
  const plannedSources = new Set(planned.map((i) => i.source).filter(Boolean));
  const plannedPrompts = new Set(planned.map((i) => i.prompt_id).filter(Boolean));
  const plannedSites = planned.map((i) => i.target_site).filter(Boolean);
  const visibility = promptVisibility(data);

  // Who is named most for each prompt (when it isn't the brand).
  const leaders = new Map<string, { name: string; share: number }>();
  const responsesByPrompt = new Map<string, string[]>();
  for (const r of data.responses) responsesByPrompt.set(r.prompt_id, [...(responsesByPrompt.get(r.prompt_id) ?? []), r.id]);
  for (const [promptId, ids] of responsesByPrompt) {
    const set = new Set(ids);
    const counts = new Map<string, number>();
    for (const m of data.mentions) if (m.mentioned && set.has(m.response_id)) counts.set(m.entity_key, (counts.get(m.entity_key) ?? 0) + 1);
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (top && top[0] !== "brand") {
      const e = entities.find((x) => x.key === top[0]);
      if (e) leaders.set(promptId, { name: e.name, share: top[1] / ids.length });
    }
  }

  const promptSuggestions = prompts
    .map((p) => ({ p, v: visibility.get(p.id) }))
    .filter(({ v }) => v && v.n > 0 && v.mentions / v.n < LOW_VISIBILITY)
    .filter(({ p }) => !plannedPrompts.has(p.id) && !plannedSources.has(`prompt:${p.id}`))
    .sort((a, b) => a.v!.mentions / a.v!.n - b.v!.mentions / b.v!.n || a.p.text.localeCompare(b.p.text))
    .map(({ p, v }): Suggestion => {
      const share = v!.mentions / v!.n;
      const leader = leaders.get(p.id);
      return {
        key: `prompt:${p.id}`,
        kind: "prompt",
        title: `Publish a page that answers "${clip(p.text, 150)}"`,
        type: typeForPrompt(p),
        promptId: p.id,
        promptText: p.text,
        targetSite: "",
        reason: `${brand} is in ${v!.mentions} of ${v!.n} answers (${pctText(share)}) for this prompt.${leader ? ` ${leader.name} is named most (${pctText(leader.share)}).` : ""}`
      };
    });

  const n = data.responses.length;
  const minCites = Math.max(2, Math.ceil(n * 0.05));
  const siteSuggestions = siteGaps(data, entities)
    .filter((s) => s.cites >= minCites && s.gap >= 2 && s.gap / s.cites >= 0.3)
    .filter((s) => !plannedSources.has(`site:${s.domain}`))
    .filter((s) => !plannedSites.some((t) => domainMatches(s.domain, t) || domainMatches(t, s.domain)))
    .sort((a, b) => b.gap - a.gap || b.cites - a.cites || a.domain.localeCompare(b.domain))
    .slice(0, MAX_SITE_SUGGESTIONS)
    .map(
      (s): Suggestion => ({
        key: `site:${s.domain}`,
        kind: "site",
        title: `Get listed on ${s.domain}`,
        type: "outreach",
        promptId: null,
        promptText: "",
        targetSite: s.domain,
        reason: `Cited in ${s.cites} of ${n} answers. ${s.gap} of those name a competitor${s.rivals.length ? ` (most often ${listNames(s.rivals, "or")})` : ""} but not ${brand}.`
      })
    );
  return [...promptSuggestions, ...siteSuggestions];
}

/* ───────────── calendar ───────────── */

/** The weeks (Monday first) covering a month, as YYYY-MM-DD days; days outside the month are included to fill weeks. */
export function monthGrid(month: string): { days: string[][]; first: string; last: string } {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const first = new Date(Date.UTC(y, m - 1, 1));
  const last = new Date(Date.UTC(y, m, 0));
  const start = new Date(first);
  start.setUTCDate(1 - ((first.getUTCDay() + 6) % 7));
  const end = new Date(last);
  end.setUTCDate(last.getUTCDate() + (6 - ((last.getUTCDay() + 6) % 7)));
  const days: string[][] = [];
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    if (!days.length || days.at(-1)!.length === 7) days.push([]);
    days.at(-1)!.push(d.toISOString().slice(0, 10));
  }
  return { days, first: first.toISOString().slice(0, 10), last: last.toISOString().slice(0, 10) };
}

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return d.toISOString().slice(0, 7);
}

export const isMonth = (v: unknown): v is string => typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
