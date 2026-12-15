/**
 * End to end against the real test database (migrations applied, RLS on) and the
 * shared @sge/jobs runner. Engines run in simulated mode, or against a stubbed
 * fetch for the live path; nothing calls a real provider.
 */
import pg from "pg";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, getPool, type Db } from "@sge/db";
import { addWebsite, createAgencyWorkspace, resolveWorkspace, setApiKey, type Actor, type WorkspaceAccess } from "@sge/core";
import { runTick } from "@sge/jobs";
import {
  addCompetitor,
  addPrompts,
  answersCsv,
  cancelScan,
  geoBudget,
  geoHistory,
  geoHome,
  geoJobHandlers,
  geoScanReport,
  listAnswers,
  saveGeoSettings,
  setCompetitorActive,
  setMonthlyBudget,
  startScan,
  summarize,
  type GeoSettingsInput
} from "../src/index";
import { tenant } from "../src/sql";

const db: Db = createDb(process.env.TEST_DATABASE_URL!);
const workerDb: Db = createDb(process.env.TEST_WORKER_DATABASE_URL!);
const owner = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_OWNER, max: 2 });

afterAll(async () => {
  await owner.end();
  await getPool(process.env.TEST_DATABASE_URL!).end();
  await getPool(process.env.TEST_WORKER_DATABASE_URL!).end();
});
afterEach(() => vi.unstubAllGlobals());

let n = 0;
async function makeWorkspace(name: string) {
  n++;
  const userId = randomUUID();
  await owner.query(`insert into auth.users (id, name, email, email_verified) values ($1, $2, $3, true)`, [userId, `U${n}`, `geo${n}-${userId.slice(0, 6)}@example.test`]);
  const actor: Actor = { userId };
  const ws = await createAgencyWorkspace(db, actor, name);
  await owner.query(`
    begin;
    select set_config('app.org_id', '${ws.id}', true);
    update subscriptions set plan_id = 'agency' where organization_id = '${ws.id}';
    commit;`);
  const access = (await resolveWorkspace(db, userId, ws.slug)) as WorkspaceAccess;
  const site = await addWebsite(db, actor, access, { url: `https://site${n}.example.com`, displayName: name });
  return { actor, access, orgId: ws.id, websiteId: site.id };
}

const SETTINGS = (over: Partial<GeoSettingsInput> = {}): GeoSettingsInput => ({
  brandName: "Futuready Media",
  brandAliases: ["Futuready"],
  category: "digital marketing agencies in Dubai",
  country: "AE",
  engines: ["chatgpt", "claude", "gemini", "perplexity"],
  runsPerPrompt: 1,
  schedule: "off",
  mode: "simulated",
  claudeModel: "claude-sonnet-5-5",
  scoring: "auto",
  ...over
});

async function drain(orgId: string, rounds = 20) {
  for (let i = 0; i < rounds; i++) {
    const r = await runTick({
      workerDb,
      appDb: db,
      handlers: geoJobHandlers(),
      types: Object.keys(geoJobHandlers()),
      workerId: `test-${i}`,
      budgetMs: 20_000,
      maxJobMs: 15_000,
      concurrency: 2,
      perOrgConcurrency: 2,
      organizationId: orgId,
      runSchedules: false
    });
    if (r.claimed === 0) return;
  }
}

const scanRow = (orgId: string, id: string) => tenant(db, orgId, (tx) => tx.one<any>(`select * from geo_scans where id = $1`, [id]));

describe("simulated scan", () => {
  let w: Awaited<ReturnType<typeof makeWorkspace>>;
  beforeAll(async () => {
    w = await makeWorkspace("Sim Agency");
    await saveGeoSettings(db, w.actor, w.access, w.websiteId, SETTINGS());
    expect(await addPrompts(db, w.actor, w.access, w.websiteId, "best digital agency in dubai\nseo agency for startups\nbest digital agency in Dubai", "discovery")).toBe(2);
    await addCompetitor(db, w.actor, w.access, w.websiteId, { name: "Brandwise", aliases: "", domain: "https://www.brandwise.example/" });
    await addCompetitor(db, w.actor, w.access, w.websiteId, { name: "Pixel Co", aliases: "PixelCo", domain: "" });
  });

  it("runs every prompt on every engine and scores the answers", async () => {
    const home = await geoHome(db, w.actor, w.access, w.websiteId);
    expect(home.next?.estimate).toMatchObject({ answers: 8, costUsd: 0 });
    const { scanId } = await startScan(db, w.actor, w.access, w.websiteId);
    await expect(startScan(db, w.actor, w.access, w.websiteId)).rejects.toMatchObject({ code: "conflict" });
    await drain(w.orgId);
    const scan = await scanRow(w.orgId, scanId);
    expect(scan).toMatchObject({ status: "done", total_jobs: 8, done_jobs: 8, failed_jobs: 0, simulated: true });
    expect(Number(scan.cost_usd)).toBe(0);

    const report = (await geoScanReport(db, w.actor, w.access, w.websiteId))!;
    expect(report.current.id).toBe(scanId);
    expect(report.data.responses).toHaveLength(8);
    expect(report.data.mentions).toHaveLength(8 * 3);
    expect(report.data.citations.length).toBeGreaterThan(8);
    const summary = summarize(report.data, report.entities);
    expect(summary.n).toBe(8);
    expect(summary.entities.map((e) => e.name)).toEqual(["Futuready Media", "Brandwise", "Pixel Co"]);
    // Simulated answers always name some tracked entity.
    expect(summary.entities.reduce((s, e) => s + e.mentions, 0)).toBeGreaterThan(0);

    const answers = await listAnswers(db, w.actor, w.access, w.websiteId, { scanId, engine: "claude" });
    expect(answers.total).toBe(2);
    expect(answers.rows[0]!.mentions).toHaveLength(3);
    const csv = await answersCsv(db, w.actor, w.access, w.websiteId, scanId);
    expect(csv.split("\r\n")[0]).toContain("Futuready Media mentioned");
    expect(csv.trim().split("\r\n")).toHaveLength(9);

    const history = await geoHistory(db, w.actor, w.access, w.websiteId);
    expect(history).toHaveLength(1);
    expect(Object.keys(history[0]!.byEngine).sort()).toEqual(["chatgpt", "claude", "gemini", "perplexity"]);
  });

  it("keeps old answers when a competitor is switched off", async () => {
    const before = (await geoScanReport(db, w.actor, w.access, w.websiteId))!;
    const pixel = before.entities.find((e) => e.name === "Pixel Co")!;
    await setCompetitorActive(db, w.actor, w.access, w.websiteId, pixel.id!, false);
    const after = (await geoScanReport(db, w.actor, w.access, w.websiteId))!;
    expect(after.entities.map((e) => e.name)).toEqual(["Futuready Media", "Brandwise"]);
    expect(after.data.mentions).toHaveLength(before.data.mentions.length);
  });

  it("can be stopped part way", async () => {
    const { scanId } = await startScan(db, w.actor, w.access, w.websiteId);
    await cancelScan(db, w.actor, w.access, w.websiteId, scanId);
    expect(await scanRow(w.orgId, scanId)).toMatchObject({ status: "cancelled", failed_jobs: 8 });
    await drain(w.orgId);
  });

  it("is invisible to another workspace", async () => {
    const other = await makeWorkspace("Other Agency");
    await expect(geoHome(db, other.actor, other.access, w.websiteId)).rejects.toMatchObject({ code: "not_found" });
    const rows = await tenant(db, other.orgId, (tx) => tx.q(`select id from geo_responses`));
    expect(rows).toHaveLength(0);
  });
});

describe("live scan (stubbed provider)", () => {
  let w: Awaited<ReturnType<typeof makeWorkspace>>;
  beforeAll(async () => {
    w = await makeWorkspace("Live Agency");
    await saveGeoSettings(db, w.actor, w.access, w.websiteId, SETTINGS({ mode: "live", engines: ["perplexity", "chatgpt"], runsPerPrompt: 2 }));
    await addPrompts(db, w.actor, w.access, w.websiteId, "best digital agency in dubai", null);
  });

  it("refuses without an API key for any chosen engine", async () => {
    await expect(startScan(db, w.actor, w.access, w.websiteId)).rejects.toThrow(/API key/);
  });

  it("asks only engines with a key, records real cost and spend", async () => {
    await setApiKey(db, w.actor, w.access, "perplexity", `pplx-${"x".repeat(40)}`);
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push(String(url));
      const body = JSON.parse(String(init.body));
      expect(body.web_search_options.user_location.country).toBe("AE");
      expect((init.headers as Record<string, string>).authorization).toMatch(/^Bearer pplx-/);
      return new Response(
        JSON.stringify({
          model: "sonar",
          choices: [{ message: { content: "1. **Futuready Media** – excellent and recommended [1].\n2. **Brandwise** – solid option." } }],
          search_results: [{ url: "https://site3.example.com/services?utm_source=x", title: "Futuready" }],
          usage: { prompt_tokens: 20, completion_tokens: 40, cost: { total_cost: 0.006 } }
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    });
    const { scanId, estimate } = await startScan(db, w.actor, w.access, w.websiteId);
    expect(estimate.byEngine.map((e) => e.engine)).toEqual(["perplexity"]);
    await drain(w.orgId);
    expect(calls).toHaveLength(2);
    const scan = await scanRow(w.orgId, scanId);
    expect(scan).toMatchObject({ status: "done", done_jobs: 2, simulated: false });
    expect(Number(scan.cost_usd)).toBeCloseTo(0.012, 5);
    expect((await geoBudget(db, w.actor, w.access)).spentUsd).toBeCloseTo(0.012, 5);
    const report = (await geoScanReport(db, w.actor, w.access, w.websiteId))!;
    const brand = summarize(report.data, report.entities).entities[0]!;
    expect(brand).toMatchObject({ visibility: 1, avgRank: 1, positiveRate: 1, citationRate: 1 });
    expect(report.data.citations[0]).toMatchObject({ url: "https://site3.example.com/services", owner_key: "brand" });
  });

  it("stops asking an engine whose key is rejected", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: { message: "Invalid API key" } }), { status: 401 }));
    const { scanId } = await startScan(db, w.actor, w.access, w.websiteId);
    await drain(w.orgId);
    const scan = await scanRow(w.orgId, scanId);
    expect(scan).toMatchObject({ status: "failed", done_jobs: 0, failed_jobs: 2 });
    const integ = await tenant(db, w.orgId, (tx) => tx.one<any>(`select last_error from integrations where provider = 'perplexity'`));
    expect(integ.last_error).toMatch(/401/);
  });

  it("enforces the monthly spending cap", async () => {
    await setMonthlyBudget(db, w.actor, w.access, 0.01);
    await expect(startScan(db, w.actor, w.access, w.websiteId)).rejects.toThrow(/spending cap/);
    await setMonthlyBudget(db, w.actor, w.access, 0.015);
    await expect(startScan(db, w.actor, w.access, w.websiteId)).rejects.toThrow(/would cost about/);
    await setMonthlyBudget(db, w.actor, w.access, 50);
  });

  it("weekly schedule creates scans through the schedule job", async () => {
    await saveGeoSettings(db, w.actor, w.access, w.websiteId, SETTINGS({ mode: "simulated", schedule: "weekly" }));
    const sched = await tenant(db, w.orgId, (tx) => tx.one<any>(`select interval_minutes, enabled from schedules where website_id = $1 and job_type = 'geo.schedule'`, [w.websiteId]));
    expect(sched).toMatchObject({ interval_minutes: 10080, enabled: true });
    await owner.query(`begin; select set_config('app.org_id', '${w.orgId}', true); update schedules set next_run_at = now() - interval '1 minute' where website_id = '${w.websiteId}'; commit;`);
    await runTick({ workerDb, appDb: db, handlers: geoJobHandlers(), types: Object.keys(geoJobHandlers()), workerId: "sched", budgetMs: 15_000, maxJobMs: 10_000, concurrency: 1, perOrgConcurrency: 1 });
    await drain(w.orgId);
    const scans = await tenant(db, w.orgId, (tx) => tx.q<any>(`select trigger, status from geo_scans where website_id = $1 order by created_at desc`, [w.websiteId]));
    expect(scans[0]).toMatchObject({ trigger: "schedule", status: "done" });
  });
});
