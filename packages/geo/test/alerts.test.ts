import { describe, expect, it } from "vitest";
import { schema } from "@sge/db";
import { ALERT_TYPES, evaluateAlerts, type AlertInput, type AlertRule } from "../src/alerts";
import type { EngineId } from "../src/engines";
import type { ScanData } from "../src/metrics";
import { buildReport, type ReportInput } from "../src/report";
import type { Entity } from "../src/types";

const ENTITIES: Entity[] = [
  { key: "brand", type: "brand", id: null, name: "Futuready Media", aliases: [], domain: "futureadymedia.com" },
  { key: "competitor:c1", type: "competitor", id: "c1", name: "Brandwise", aliases: [], domain: "brandwise.example" }
];

interface Row {
  prompt: string;
  engine?: EngineId;
  brand?: boolean | number; // true or a rank
  comp?: boolean | number;
  tone?: "positive" | "neutral" | "negative";
  evidence?: string;
  cites?: string[];
  /** Leave the competitor out entirely (it wasn't tracked yet). */
  untracked?: boolean;
}

let seq = 0;
function data(rows: Row[]): ScanData {
  const out: ScanData = { responses: [], mentions: [], citations: [] };
  for (const r of rows) {
    const id = `r${++seq}`;
    out.responses.push({ id, engine: r.engine ?? "chatgpt", prompt_id: r.prompt, search_queries: [], other_brands: [] });
    out.mentions.push({
      response_id: id,
      entity_key: "brand",
      mentioned: !!r.brand,
      rank: typeof r.brand === "number" ? r.brand : null,
      sentiment: r.brand ? (r.tone ?? "neutral") : null,
      evidence: r.evidence ?? null
    });
    if (!r.untracked)
      out.mentions.push({ response_id: id, entity_key: "competitor:c1", mentioned: !!r.comp, rank: typeof r.comp === "number" ? r.comp : null, sentiment: r.comp ? "neutral" : null });
    for (const url of r.cites ?? []) {
      const domain = new URL(url).hostname;
      out.citations.push({
        response_id: id,
        url,
        domain,
        title: null,
        kind: "cited",
        owner_key: domain === "futureadymedia.com" ? "brand" : domain === "brandwise.example" ? "competitor:c1" : null
      });
    }
  }
  return out;
}

/** n rows for a prompt, the first `hits` of which mention the brand. */
const rows = (prompt: string, n: number, hits: number, extra: Partial<Row> = {}): Row[] =>
  Array.from({ length: n }, (_, i) => ({ prompt, brand: i < hits, ...extra }));

const input = (now: ScanData, before: ScanData | null, over: Partial<AlertInput> = {}): AlertInput => ({
  scan: { id: "s2", status: "done", failed_jobs: 0, total_jobs: now.responses.length },
  previous: before ? { id: "s1" } : null,
  data: now,
  previousData: before,
  entities: ENTITIES,
  prompts: new Map([
    ["p1", "best digital agency in dubai"],
    ["p2", "seo agency for startups"]
  ]),
  rules: [],
  ...over
});

const types = (i: AlertInput) => evaluateAlerts(i).map((a) => a.type);

describe("alert rules", () => {
  it("match the database's list of alert types", () => {
    expect([...ALERT_TYPES]).toEqual([...schema.GEO_ALERT_TYPES]);
  });

  it("flag a visibility drop at the threshold, critical at twice it", () => {
    const before = data(rows("p1", 10, 6));
    const small = evaluateAlerts(input(data(rows("p1", 10, 5)), before));
    expect(small).toHaveLength(1);
    expect(small[0]).toMatchObject({ type: "visibility_drop", severity: "warning", title: "Visibility fell 10 points" });
    const big = evaluateAlerts(input(data(rows("p1", 10, 1)), before)).find((a) => a.type === "visibility_drop")!;
    expect(big.severity).toBe("critical");
    expect(big.link).toBe("?scan=s2");
    // Under the threshold: nothing.
    expect(types(input(data(rows("p1", 10, 6)), before))).toEqual([]);
    expect(types(input(data(rows("p1", 10, 5)), before, { rules: [{ type: "visibility_drop", enabled: true, threshold: 20 }] }))).toEqual([]);
    // Switched off.
    const off: AlertRule[] = [{ type: "visibility_drop", enabled: false, threshold: 5 }];
    expect(types(input(data(rows("p1", 10, 1)), before, { rules: off }))).not.toContain("visibility_drop");
  });

  it("compares like for like: a newly added prompt doesn't count as a drop", () => {
    const before = data(rows("p1", 4, 2));
    const now = data([...rows("p1", 4, 2), ...rows("p2", 4, 0)]);
    expect(types(input(now, before))).toEqual([]);
  });

  it("flag a single engine that drops", () => {
    const before = data([...rows("p1", 4, 4, { engine: "gemini" }), ...rows("p1", 4, 2, { engine: "claude" })]);
    const now = data([...rows("p1", 4, 4, { engine: "gemini" }), ...rows("p1", 4, 1, { engine: "claude" })]);
    const alerts = evaluateAlerts(input(now, before)).filter((a) => a.type === "engine_drop");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ subject: "claude", title: "Claude mentions you 25 points less", severity: "critical" });
  });

  it("flag a competitor that overtakes, but not one that wasn't tracked before", () => {
    const before = data([{ prompt: "p1", brand: true, comp: true }, { prompt: "p1", brand: true }]);
    const now = data([{ prompt: "p1", brand: true, comp: true }, { prompt: "p1", comp: true }]);
    const a = evaluateAlerts(input(now, before)).find((x) => x.type === "competitor_overtakes")!;
    expect(a).toMatchObject({ subject: "competitor:c1", title: "Brandwise is now ahead of you", link: "competitors?scan=s2" });
    const untracked = data([{ prompt: "p1", brand: true, untracked: true }, { prompt: "p1", brand: true, untracked: true }]);
    expect(types(input(now, untracked))).not.toContain("competitor_overtakes");
  });

  it("flag a slip in average position", () => {
    const before = data([{ prompt: "p1", brand: 1 }, { prompt: "p1", brand: 2 }]);
    const now = data([{ prompt: "p1", brand: 2 }, { prompt: "p1", brand: 3 }]);
    const a = evaluateAlerts(input(now, before)).find((x) => x.type === "position_slip")!;
    expect(a).toMatchObject({ severity: "critical", title: "Average position slipped to #2.5" });
    const tiny = data([{ prompt: "p1", brand: 1 }, { prompt: "p1", brand: 2.2 as number }]);
    expect(types(input(tiny, before))).not.toContain("position_slip");
  });

  it("flag lost prompts one by one, and as one alert past five", () => {
    const before = data([...rows("p1", 2, 2), ...rows("p2", 4, 1)]);
    const now = data([...rows("p1", 2, 0), ...rows("p2", 4, 0)]);
    const lost = evaluateAlerts(input(now, before, { rules: [{ type: "visibility_drop", enabled: false, threshold: 5 }] })).filter((a) => a.type === "prompt_lost");
    expect(lost.map((a) => [a.subject, a.severity])).toEqual([
      ["p1", "warning"],
      ["p2", "info"]
    ]);
    expect(lost[0]!.title).toContain("best digital agency in dubai");
    expect(lost[0]!.link).toBe("answers?scan=s2&prompt=p1");

    const ids = ["a", "b", "c", "d", "e", "f"];
    const many = evaluateAlerts(input(data(ids.flatMap((p) => rows(p, 1, 0))), data(ids.flatMap((p) => rows(p, 1, 1))))).filter((a) => a.type === "prompt_lost");
    expect(many).toHaveLength(1);
    expect(many[0]).toMatchObject({ subject: "group", title: "6 prompts no longer mention you" });
  });

  it("flag failed answers; a failed scan raises only that", () => {
    const before = data(rows("p1", 4, 4));
    const a = evaluateAlerts(input(data(rows("p1", 4, 0)), before, { scan: { id: "s2", status: "done", failed_jobs: 2, total_jobs: 6 } }));
    expect(a.find((x) => x.type === "failed_requests")).toMatchObject({ severity: "warning", title: "2 of 6 answers failed" });
    const failed = evaluateAlerts(input(data([]), before, { scan: { id: "s2", status: "failed", failed_jobs: 6, total_jobs: 6 } }));
    expect(failed.map((x) => [x.type, x.severity])).toEqual([["failed_requests", "critical"]]);
    expect(types(input(data(rows("p1", 4, 0)), before, { scan: { id: "s2", status: "cancelled", failed_jobs: 3, total_jobs: 6 } }))).toEqual([]);
  });

  it("need a previous scan to compare with", () => {
    expect(types(input(data(rows("p1", 4, 0)), null))).toEqual([]);
  });
});

const reportInput = (now: ScanData, before: ScanData | null, over: Partial<ReportInput> = {}): ReportInput => ({
  website: { domain: "futureadymedia.com", name: "Futuready Media" },
  settings: { brand_name: "Futuready Media", schedule: "weekly" },
  entities: ENTITIES,
  data: now,
  previousData: before,
  prompts: new Map([
    ["p1", { text: "best digital agency in dubai", active: true }],
    ["p2", { text: "seo agency for startups", active: true }]
  ]),
  activePrompts: 20,
  ...over
});

describe("report", () => {
  it("summarises the scan and the change", () => {
    const r = buildReport(reportInput(data(rows("p1", 4, 3, { engine: "claude" })), data(rows("p1", 4, 2, { engine: "claude" }))));
    expect(r.summary[0]).toBe("Futuready Media was mentioned in 75% of 4 answers from 1 AI engine, up 25 points on the previous scan.");
    expect(r.gains).toEqual([expect.objectContaining({ promptId: "p1", change: 25 })]);
    expect(r.drops).toEqual([]);
  });

  it("chooses next steps from the numbers, most important first", () => {
    const now = data([
      { prompt: "p1", engine: "chatgpt", brand: 3, tone: "negative", evidence: "Futuready is expensive.", cites: ["https://reviews.example/a"] },
      { prompt: "p1", engine: "chatgpt", brand: 4, tone: "negative", evidence: "Support is slow at Futuready.", cites: ["https://reviews.example/b"] },
      { prompt: "p1", engine: "gemini", comp: 1, cites: ["https://listings.example/x"] },
      { prompt: "p2", engine: "gemini", comp: 1 },
      { prompt: "p2", engine: "chatgpt", comp: 1 }
    ]);
    const r = buildReport(reportInput(now, null));
    expect(r.steps.map((s) => s.title)).toEqual([
      "Get listed on the sites AI engines cite most",
      "Create content for the prompt that never mentions you",
      "Address the criticisms in answers",
      "Find out why Gemini rarely mentions you",
      "Close the gap with Brandwise",
      "Move up in ranked lists"
    ]);
    expect(r.steps[0]!.detail).toContain("reviews.example");
    expect(r.steps[2]!.detail).toContain("for example “Futuready is expensive” and “Support is slow at Futuready”. Answer");
  });

  it("always gives at least three steps", () => {
    const r = buildReport(reportInput(data(rows("p1", 4, 4, { brand: 1, cites: ["https://futureadymedia.com/"] })), null, { settings: { brand_name: "F", schedule: "off" }, activePrompts: 3 }));
    expect(r.steps.map((s) => s.title)).toEqual(["Scan on a schedule", "Track more buyer questions", "Scan again after you publish"]);
  });
});
