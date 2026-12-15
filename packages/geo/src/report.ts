// The printable scan report: one scan against the previous one, an executive
// summary written from the numbers, and 3–6 next steps chosen by fixed rules.
import { ENGINES, type EngineId } from "./engines";
import { brandOf, enginesIn, promptVisibility, shared, subset, summarize, topDomains, type DomainStat, type EntitySummary, type ScanData } from "./metrics";
import type { Entity } from "./types";
import { rankLabel, ratio, roundAway } from "./util";

export interface ReportInput {
  website: { domain: string; name: string };
  settings: { brand_name: string; schedule: string };
  entities: Entity[];
  data: ScanData;
  previousData: ScanData | null;
  prompts: Map<string, { text: string; active: boolean }>;
  /** Active prompts right now (to suggest tracking more). */
  activePrompts: number;
}

export interface EngineLine {
  engine: EngineId;
  label: string;
  answers: number;
  visibility: number | null;
  previous: number | null;
  avgRank: number | null;
  cited: number | null;
  leader: string | null;
}

export interface PromptChange {
  promptId: string;
  text: string;
  now: number | null;
  before: number | null;
  /** Points (−100 to 100). */
  change: number;
}

export interface NextStep {
  title: string;
  detail: string;
  /** Page inside the AI visibility section. */
  link: string | null;
}

export interface Report {
  summary: string[];
  brand: EntitySummary;
  brandBefore: EntitySummary | null;
  engines: EngineLine[];
  competitors: { now: EntitySummary; before: EntitySummary | null }[];
  gains: PromptChange[];
  drops: PromptChange[];
  sites: DomainStat[];
  steps: NextStep[];
  /** True when prompt changes only cover the prompts and engines both scans asked. */
  partial: boolean;
}

const pct = (x: number | null) => (x === null ? "–" : `${Math.round(x * 100)}%`);
const quote = (t: string, max = 80) => `“${t.length > max ? `${t.slice(0, max - 1)}…` : t}”`;
const list = (items: string[]) => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

export function buildReport(input: ReportInput): Report {
  const { entities, data, previousData } = input;
  const now = summarize(data, entities);
  const before = previousData ? summarize(previousData, entities) : null;
  const brand = brandOf(now);
  const brandBefore = before ? brandOf(before) : null;
  const engines = enginesIn(data);

  const engineLines: EngineLine[] = engines.map((engine) => {
    const s = summarize(subset(data, (r) => r.engine === engine), entities);
    const p = previousData ? summarize(subset(previousData, (r) => r.engine === engine), entities) : null;
    const b = brandOf(s);
    const leader = [...s.entities].sort((x, y) => y.mentions - x.mentions)[0];
    return {
      engine,
      label: ENGINES[engine].label,
      answers: s.n,
      visibility: b.visibility,
      previous: p && p.n ? brandOf(p).visibility : null,
      avgRank: b.avgRank,
      cited: b.citationRate,
      leader: leader && leader.mentions > 0 ? leader.name : null
    };
  });

  const competitors = now.entities
    .filter((e) => e.type === "competitor")
    .map((e) => ({ now: e, before: before?.entities.find((x) => x.key === e.key) ?? null }))
    .sort((a, b) => (b.now.visibility ?? 0) - (a.now.visibility ?? 0));

  // Prompt gains and drops, like for like.
  let gains: PromptChange[] = [];
  let drops: PromptChange[] = [];
  let partial = false;
  if (previousData) {
    const both = shared(data, previousData);
    partial = both.partial;
    const a = promptVisibility(both.current);
    const b = promptVisibility(both.previous);
    const changes: PromptChange[] = [];
    for (const [id, cur] of a) {
      const was = b.get(id);
      if (!was) continue;
      const n = ratio(cur.mentions, cur.n);
      const p = ratio(was.mentions, was.n);
      if (n === null || p === null) continue;
      changes.push({ promptId: id, text: input.prompts.get(id)?.text ?? "A prompt", now: n, before: p, change: (n - p) * 100 });
    }
    gains = changes.filter((c) => c.change > 0).sort((x, y) => y.change - x.change || x.text.localeCompare(y.text)).slice(0, 5);
    drops = changes.filter((c) => c.change < 0).sort((x, y) => x.change - y.change || x.text.localeCompare(y.text)).slice(0, 5);
  }

  const sites = topDomains(data, 8);

  /* Executive summary */
  const summary: string[] = [];
  const change = brand.visibility !== null && brandBefore?.visibility != null ? roundAway((brand.visibility - brandBefore.visibility) * 100) : null;
  summary.push(
    `${brand.name} was mentioned in ${pct(brand.visibility)} of ${now.n} answer${now.n === 1 ? "" : "s"} from ${engines.length} AI engine${engines.length === 1 ? "" : "s"}` +
      (change === null ? "." : change === 0 ? ", the same as the previous scan." : `, ${change > 0 ? "up" : "down"} ${Math.abs(change)} point${Math.abs(change) === 1 ? "" : "s"} on the previous scan.`)
  );
  if (brand.avgRank !== null) summary.push(`When answers list options, it appears at ${rankLabel(brand.avgRank)} on average and comes first in ${pct(brand.top1Rate)} of answers.`);
  const ranked = engineLines.filter((e) => e.visibility !== null).sort((x, y) => (y.visibility ?? 0) - (x.visibility ?? 0));
  if (ranked.length >= 2 && ranked[0]!.visibility !== ranked[ranked.length - 1]!.visibility) {
    const top = ranked[0]!;
    const low = ranked[ranked.length - 1]!;
    summary.push(`${top.label} mentions it most (${pct(top.visibility)}) and ${low.label} least (${pct(low.visibility)}).`);
  }
  const leader = competitors[0]?.now;
  if (leader && (leader.visibility ?? 0) > (brand.visibility ?? 0)) {
    summary.push(`${leader.name} is mentioned more often (${pct(leader.visibility)}).`);
  } else if (competitors.length) {
    summary.push(`No tracked competitor is mentioned more often.`);
  }
  if (brand.citationRate !== null) {
    summary.push(`Answers link to ${input.website.domain} in ${pct(brand.citationRate)} of answers.`);
  }

  /* Next steps, in priority order */
  const steps: NextStep[] = [];
  const thirdParty = sites.filter((s) => !s.ownerKey).slice(0, 3);
  if (brand.citationRate !== null && brand.citationRate < 0.25 && thirdParty.length) {
    steps.push({
      title: "Get listed on the sites AI engines cite most",
      detail: `Answers link to your site in ${pct(brand.citationRate)} of answers, but lean on ${list(thirdParty.map((s) => s.domain))}. A listing, review or article there gives the engines a source that names you.`,
      link: "citations"
    });
  }
  const perPrompt = [...promptVisibility(data).entries()]
    .map(([id, v]) => ({ id, text: input.prompts.get(id)?.text ?? "A prompt", vis: ratio(v.mentions, v.n) ?? 0 }))
    .sort((a, b) => a.vis - b.vis || a.text.localeCompare(b.text));
  const zero = perPrompt.filter((p) => p.vis === 0);
  if (zero.length) {
    steps.push({
      title: `Create content for ${zero.length === 1 ? "the prompt that never mentions you" : `the ${zero.length} prompts that never mention you`}`,
      detail: `No answer mentions you for ${list(zero.slice(0, 3).map((p) => quote(p.text, 70)))}${zero.length > 3 ? " and others" : ""}. A page that answers the question directly, with specifics, gives engines something to cite.`,
      link: "prompts"
    });
  } else {
    const weak = perPrompt.filter((p) => p.vis < 1).slice(0, 3);
    if (weak.length) {
      steps.push({
        title: "Strengthen your weakest prompts",
        detail: `You're mentioned least for ${list(weak.map((p) => `${quote(p.text, 60)} (${pct(p.vis)})`))}.`,
        link: "prompts"
      });
    }
  }
  const negative = brand.sentiment.negative;
  if (brand.mentions > 0 && negative >= 2 && negative / brand.mentions >= 0.12) {
    const quotes = data.mentions
      .filter((m) => m.entity_key === "brand" && m.mentioned && m.sentiment === "negative" && m.evidence)
      // Without the closing full stop, so the quote sits inside our own sentence.
      .map((m) => m.evidence!.trim().replace(/\.+$/, ""))
      .filter((v, i, a) => v && a.indexOf(v) === i)
      .slice(0, 2);
    steps.push({
      title: "Address the criticisms in answers",
      detail: `${negative} of the answers that mention you (${pct(negative / brand.mentions)}) are negative${quotes.length ? `, for example ${list(quotes.map((q) => quote(q, 140)))}` : ""}. Answer these points on your own pages and in reviews.`,
      link: "answers?brand=yes&sentiment=negative"
    });
  }
  const withVis = engineLines.filter((e) => e.visibility !== null);
  if (withVis.length >= 2) {
    const avg = withVis.reduce((s, e) => s + (e.visibility ?? 0), 0) / withVis.length;
    const low = [...withVis].sort((a, b) => (a.visibility ?? 0) - (b.visibility ?? 0))[0]!;
    if ((avg - (low.visibility ?? 0)) * 100 >= 15) {
      steps.push({
        title: `Find out why ${low.label} rarely mentions you`,
        detail: `${low.label} mentions you in ${pct(low.visibility)} of answers against ${pct(avg)} across engines. Check which sites it cites for your prompts and whether you appear there.`,
        link: "engines"
      });
    }
  }
  if (leader && brand.visibility !== null && leader.visibility !== null && (leader.visibility - brand.visibility) * 100 >= 10) {
    steps.push({
      title: `Close the gap with ${leader.name}`,
      detail: `${leader.name} is mentioned in ${pct(leader.visibility)} of answers and you in ${pct(brand.visibility)}. Compare the pages and listings the engines cite for them with yours.`,
      link: "competitors"
    });
  }
  if (brand.avgRank !== null && brand.avgRank > 2.5) {
    steps.push({
      title: "Move up in ranked lists",
      detail: `When answers list options you appear at ${rankLabel(brand.avgRank)} on average. Clear comparisons, reviews and specific claims (prices, results, specialities) help engines put you higher.`,
      link: "answers?brand=yes"
    });
  }
  const fillers: NextStep[] = [];
  if (input.settings.schedule === "off") fillers.push({ title: "Scan on a schedule", detail: "AI answers change week to week. A weekly scan shows trends and raises alerts when something drops.", link: "settings" });
  if (input.activePrompts < 10) fillers.push({ title: "Track more buyer questions", detail: `You track ${input.activePrompts} prompt${input.activePrompts === 1 ? "" : "s"}. 10 to 30 questions across discovery, comparison and brand searches give steadier numbers.`, link: "prompts" });
  if (!competitors.length) fillers.push({ title: "Add competitors", detail: "Tracking two or three competitors shows who the engines recommend instead of you.", link: "competitors" });
  fillers.push({ title: "Scan again after you publish", detail: "Re-run a scan a few weeks after new pages or listings go live, and compare the reports.", link: "scans" });
  for (const f of fillers) if (steps.length < 3) steps.push(f);

  return {
    summary,
    brand,
    brandBefore,
    engines: engineLines,
    competitors,
    gains,
    drops,
    sites,
    steps: steps.slice(0, 6),
    partial
  };
}
