// Simulated answers, so the whole pipeline can be tried without API keys or cost.
// Every simulated answer is stored with simulated = true and labelled in the UI.
// Nothing here reflects what a real AI engine says.
import type { Entity } from "../types";
import { clamp, hashString, seededRandom, type Citation } from "../util";
import type { EngineId, EngineResult } from "./types";

const unit = (text: string) => hashString(text) / 4294967296;

const PUBLISHERS = [
  "reviewhub.example", "saasradar.example", "techcompare.example", "industryweekly.example",
  "bestpicks.example", "community.example", "videoguide.example", "buyersguide.example"
];
const OTHER_BRANDS = ["Brightdesk", "Quillo", "Stackwise", "Orbitly", "Pinecrest", "Kitebase", "Lumen HQ"];
const TREND: Record<EngineId, number> = { chatgpt: 0.008, claude: 0.012, gemini: 0.004, perplexity: 0.015 };

const TEMPLATES = {
  positive: [
    "{name} stands out for its clear process and fast turnaround.",
    "{name} is a strong all-rounder that reviewers consistently rate highly.",
    "{name} is widely recommended for {audience} thanks to its flexible approach.",
    "{name} offers excellent value, with transparent pricing and reliable support."
  ],
  neutral: [
    "{name} covers the core services most {audience} need.",
    "{name} is a solid option if you already work with its partners.",
    "{name} provides reporting, strategy and execution under one roof."
  ],
  negative: [
    "{name} is capable, but clients often mention slow communication.",
    "{name} works, though reviewers say pricing gets expensive as you grow.",
    "{name} is popular, but some teams find it limited for specialised work."
  ]
} as const;

type Tone = keyof typeof TEMPLATES;
interface Candidate { type: "brand" | "competitor" | "other"; name: string; aliases: string[]; domain: string | null; named: boolean; strength: number }

const audienceFor = (category: string | null) => /\bfor\s+(.+)$/i.exec(category ?? "")?.[1]?.trim() || "businesses";
const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
const titleCase = (text: string) => text.replace(/\b\w/g, (c) => c.toUpperCase());

function strengthOf(e: Entity, engine: EngineId, prompt: string, scanIndex: number): number {
  const base = 0.25 + 0.55 * unit(`${e.name}|base`);
  const engineBias = (unit(`${e.name}|${engine}`) - 0.5) * 0.4;
  const promptBias = (unit(`${e.name}|${prompt}`) - 0.5) * 0.3;
  const trend = e.type === "brand" ? TREND[engine] * scanIndex : 0;
  return clamp(base + engineBias + promptBias + trend, 0.03, 0.97);
}

function pickTone(rng: () => number, name: string): Tone {
  const bias = (unit(`${name}|tone`) - 0.5) * 0.5;
  const r = rng();
  if (r < 0.4 + bias) return "positive";
  if (r > 0.85 - bias / 2) return "negative";
  return "neutral";
}

export function simulate(o: { engine: EngineId; prompt: string; category: string | null; entities: Entity[]; scanIndex: number; seed: string }): EngineResult {
  const { engine, prompt, entities, scanIndex } = o;
  const rng = seededRandom(o.seed);
  const audience = audienceFor(o.category);
  const lowerPrompt = prompt.toLowerCase();
  const asksForAlternatives = /\balternatives?\b/i.test(prompt);
  const pool: Candidate[] = [
    ...entities.map((e) => ({ type: e.type, name: e.name, aliases: e.aliases, domain: e.domain, entity: e })),
    ...OTHER_BRANDS.map((name) => ({ type: "other" as const, name, aliases: [] as string[], domain: null, entity: null }))
  ]
    .map((e) => {
      const named = [e.name, ...e.aliases].some((n) => n && lowerPrompt.includes(n.toLowerCase()));
      const s = e.entity ? strengthOf(e.entity, engine, prompt, scanIndex) : 0.15 + 0.35 * unit(`${e.name}|${engine}`);
      return { type: e.type, name: e.name, aliases: e.aliases, domain: e.domain, named, strength: named ? 0.99 : s };
    })
    // "Alternatives to X" answers list other options, not X itself.
    .filter((e) => !(asksForAlternatives && e.named));

  let picked = pool.filter((e) => e.named || rng() < e.strength);
  if (picked.length < 3) {
    const rest = pool.filter((e) => !picked.includes(e)).sort((a, b) => b.strength - a.strength);
    picked = picked.concat(rest.slice(0, 3 - picked.length));
  }
  picked = picked
    .map((e) => ({ e, score: e.strength + rng() * 0.35 + (e.named ? 0.5 : 0) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 3 + Math.floor(rng() * 3))
    .map((x) => x.e);

  const items = picked.map((e) => {
    const options = TEMPLATES[pickTone(rng, e.name)];
    const sentence = options[Math.floor(rng() * options.length)]!.replace("{name}", e.name).replace("{audience}", audience);
    return { e, sentence };
  });
  const answer = rng() < 0.15 ? proseAnswer(items, engine) : listAnswer(items, engine, o.category);

  const citations: Citation[] = [];
  const publishers = [...PUBLISHERS].sort((a, b) => unit(`${engine}|${a}`) - unit(`${engine}|${b}`));
  const publisherCount = 2 + Math.floor(rng() * 3);
  for (const domain of publishers.slice(0, publisherCount)) {
    citations.push({ url: `https://${domain}/${slug(prompt)}`, title: `${titleCase(slug(prompt).replace(/-/g, " "))} | ${domain}`, kind: "cited" });
  }
  for (const { e } of items) {
    if (!e.domain) continue;
    const citeTrend = e.type === "brand" ? 0.02 * scanIndex : 0;
    if (rng() < clamp(0.35 + citeTrend, 0, 0.9)) citations.push({ url: `https://${e.domain}/`, title: `${e.name} – official site`, kind: "cited" });
  }
  if (engine !== "perplexity") {
    for (const domain of publishers.slice(publisherCount, publisherCount + 2)) {
      citations.push({ url: `https://${domain}/${slug(prompt)}-guide`, title: domain, kind: "source" });
    }
  }
  const top = items[0]?.e.name ?? "";
  const second = items[1]?.e.name ?? "";
  const searchQueries =
    engine === "perplexity"
      ? []
      : [prompt.replace(/\?$/, "").toLowerCase().slice(0, 80), `${o.category || "best options"} reviews 2026`, top && second ? `${top} vs ${second}` : ""]
          .filter(Boolean)
          .slice(0, 1 + Math.floor(rng() * 3));
  return { answer, citations, searchQueries, model: `simulated-${engine}`, inputTokens: 0, outputTokens: Math.round(answer.length / 4), costUsd: 0 };
}

type Item = { e: Candidate; sentence: string };

/** In a list the item already names the brand, so the sentence says "It ...". */
function asItem(it: Item): string {
  const name = it.e.name;
  return it.sentence.startsWith(`${name} `) ? `It ${it.sentence.slice(name.length + 1)}` : it.sentence;
}

function listAnswer(items: Item[], engine: EngineId, category: string | null): string {
  const forWhat = category ? ` for ${category.replace(/^.*?\bfor\s+/i, "")}` : "";
  const names = items.map((i) => i.e.name);
  switch (engine) {
    case "chatgpt":
      return [
        `Here are some of the strongest options${forWhat}, based on recent reviews and what clients report:`,
        "",
        ...items.map((it, i) => `${i + 1}. **${it.e.name}** – ${asItem(it)}`),
        "",
        `**Bottom line:** start with ${names[0]} if you want the safest pick, or compare ${names[1]} and ${names.at(-1)} if budget matters most.`
      ].join("\n");
    case "claude":
      return [
        "There isn't one right answer; it depends on your budget, goals and how hands-on you want the partner to be. These come up most often:",
        "",
        ...items.map((it, i) => `${i + 1}. **${it.e.name}**: ${asItem(it)}`),
        "",
        "If you tell me your budget and goals, I can narrow this down."
      ].join("\n");
    case "gemini":
      return [
        "Choosing the right partner depends on your goals. Here is a breakdown of the leading options:",
        "",
        ...items.flatMap((it, i) => [`### ${i + 1}. ${it.e.name}`, it.sentence, ""]),
        `**Summary:** ${names[0]} leads on overall fit, while ${names[1]} is worth a look for smaller budgets.`
      ].join("\n");
    default:
      return [
        `Several options are frequently recommended${forWhat} [1][2].`,
        "",
        ...items.map((it, i) => `- **${it.e.name}**: ${asItem(it)} [${(i % 3) + 1}]`),
        "",
        `Most comparisons rank ${names[0]} and ${names[1]} highest overall [2][3].`
      ].join("\n");
  }
}

function proseAnswer(items: Item[], engine: EngineId): string {
  const names = items.map((i) => i.e.name);
  const list = `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  const cite = engine === "perplexity" ? " [1]" : "";
  return [`Popular choices include ${list}.${cite}`, "", ...items.map((it) => it.sentence)].join(" ").replace(/ {2,}/g, " ");
}
