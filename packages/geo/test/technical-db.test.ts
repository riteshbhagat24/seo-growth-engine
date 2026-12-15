/**
 * Phase 4 services against the real test database (migrations applied, RLS on):
 * AI readiness from audits, AI crawler log totals, and AI traffic from GA4 rows.
 */
import pg from "pg";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, getPool, type Db } from "@sge/db";
import { acceptInvitation, addWebsite, createAgencyWorkspace, inviteMember, resolveWorkspace, type Actor, type WorkspaceAccess } from "@sge/core";
import { aiReadiness } from "@sge/seo-rules";
import { aiReadinessReport, aiTrafficReport, crawlerReport, deleteCrawlerUpload, MAX_CRAWLER_UPLOADS, saveCrawlerUpload } from "../src/index";
import { sampleLog, summarizeLog } from "../src/logs";
import { tenant } from "../src/sql";

const db: Db = createDb(process.env.TEST_DATABASE_URL!);
const owner = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_OWNER, max: 2 });

afterAll(async () => {
  await owner.end();
  await getPool(process.env.TEST_DATABASE_URL!).end();
});

let n = 0;
async function makeUser() {
  n++;
  const userId = randomUUID();
  const email = `tech${n}-${userId.slice(0, 6)}@example.test`;
  await owner.query(`insert into auth.users (id, name, email, email_verified) values ($1, $2, $3, true)`, [userId, `T${n}`, email]);
  return { userId, email };
}

/** Runs owner SQL inside one workspace's tenant context. */
async function asOwner(orgId: string, text: string, params: unknown[] = []) {
  const c = await owner.connect();
  try {
    await c.query("begin");
    await c.query(`select set_config('app.org_id', $1, true)`, [orgId]);
    const r = await c.query(text, params);
    await c.query("commit");
    return r;
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}

async function makeWorkspace(name: string) {
  const u = await makeUser();
  const actor: Actor = { userId: u.userId };
  const ws = await createAgencyWorkspace(db, actor, name);
  await asOwner(ws.id, `update subscriptions set plan_id = 'agency' where organization_id = $1`, [ws.id]);
  const access = (await resolveWorkspace(db, u.userId, ws.slug)) as WorkspaceAccess;
  const site = await addWebsite(db, actor, access, { url: `https://tech${n}.example.com`, displayName: name });
  async function viewer() {
    const v = await makeUser();
    const { token } = await inviteMember(db, actor, access, { email: v.email, role: "viewer", clientIds: [] });
    await acceptInvitation(db, { userId: v.userId }, token);
    return { actor: { userId: v.userId } as Actor, access: (await resolveWorkspace(db, v.userId, ws.slug)) as WorkspaceAccess };
  }
  return { actor, access, orgId: ws.id, websiteId: site.id, viewer };
}

let w: Awaited<ReturnType<typeof makeWorkspace>>;
let other: Awaited<ReturnType<typeof makeWorkspace>>;
beforeAll(async () => {
  w = await makeWorkspace("Tech One");
  other = await makeWorkspace("Tech Two");
});

const code = (p: Promise<unknown>) => p.then(() => "ok", (e: { code?: string; message?: string }) => e.code ?? `unexpected: ${e.message}`);

/* ─────────────────────────────── AI readiness ───────────────────────────── */

async function insertAudit(orgId: string, websiteId: string, opts: { ai?: unknown; status?: string; at: string }) {
  const crawl = await asOwner(orgId, `insert into crawls (id, organization_id, website_id, start_url, max_pages) values ($1, $2, $3, 'https://x.test/', 10) returning id`, [
    randomUUID(),
    orgId,
    websiteId
  ]);
  const summary = opts.ai === undefined ? { rules: {}, stats: {} } : { rules: {}, stats: {}, ai: opts.ai };
  const a = await asOwner(
    orgId,
    `insert into audits (id, organization_id, website_id, crawl_id, status, summary, created_at) values ($1, $2, $3, $4, $5, $6, $7) returning id`,
    [randomUUID(), orgId, websiteId, crawl.rows[0].id, opts.status ?? "completed", JSON.stringify(summary), opts.at]
  );
  return a.rows[0].id as string;
}

const readiness = (robotsTxt: string) =>
  aiReadiness({ startUrl: "https://x.test/", robotsStatus: 200, robotsTxt, llmsTxt: null, sitemapUrlCount: 0, pages: [] });

describe("AI readiness report", () => {
  let oldAudit: string;
  let newAudit: string;

  it("is empty before any audit", async () => {
    const r = await aiReadinessReport(db, w.actor, w.access, w.websiteId);
    expect(r).toMatchObject({ audit: null, history: [], running: null });
  });

  it("shows the newest completed audit, its history and a running one", async () => {
    oldAudit = await insertAudit(w.orgId, w.websiteId, { at: "2026-12-01T00:00:00Z" });
    newAudit = await insertAudit(w.orgId, w.websiteId, { ai: readiness("User-agent: GPTBot\nDisallow: /\n"), at: "2026-12-10T00:00:00Z" });
    const running = await insertAudit(w.orgId, w.websiteId, { status: "crawling", at: "2026-12-12T00:00:00Z" });
    const r = await aiReadinessReport(db, w.actor, w.access, w.websiteId);
    expect(r.audit?.id).toBe(newAudit);
    expect(r.audit?.ai?.bots.find((b) => b.id === "gptbot")).toMatchObject({ allowed: false });
    expect(r.history.map((h) => [h.id, h.score === null])).toEqual([
      [newAudit, false],
      [oldAudit, true]
    ]);
    expect(r.running).toEqual({ id: running, status: "crawling" });

    // An audit from before AI readiness has no score, and isn't an error.
    expect((await aiReadinessReport(db, w.actor, w.access, w.websiteId, oldAudit)).audit).toMatchObject({ id: oldAudit, ai: null });
    expect(await code(aiReadinessReport(db, w.actor, w.access, w.websiteId, running))).toBe("not_found");
    expect(await code(aiReadinessReport(db, w.actor, w.access, w.websiteId, "not-a-uuid"))).toBe("not_found");
  });

  it("is invisible to other workspaces", async () => {
    expect(await code(aiReadinessReport(db, other.actor, other.access, w.websiteId))).toBe("not_found");
    expect(await code(aiReadinessReport(db, other.actor, other.access, other.websiteId, newAudit))).toBe("not_found");
  });
});

/* ─────────────────────────────── AI crawlers ────────────────────────────── */

describe("AI crawler logs", () => {
  const summary = summarizeLog(sampleLog("2026-12-14", 3, 120));
  let id: string;

  it("saves the totals and reports them with robots.txt verdicts", async () => {
    ({ id } = await saveCrawlerUpload(db, w.actor, w.access, w.websiteId, { name: "  access.log  ", summary }));
    const r = await crawlerReport(db, w.actor, w.access, w.websiteId);
    expect(r.uploads).toHaveLength(1);
    expect(r.upload).toMatchObject({
      id,
      name: "access.log",
      simulated: false,
      format: "combined",
      requests: summary.requests,
      aiRequests: summary.aiRequests,
      firstDay: "2026-12-12",
      lastDay: "2026-12-14"
    });
    expect(r.upload?.summary).toEqual(summary);
    // Verdicts come from the newest audit with AI readiness (blocked GPTBot above).
    expect(r.robots?.bots.gptbot).toMatchObject({ allowed: false });
    expect(r.robots?.bots.claudebot).toMatchObject({ allowed: true });
  });

  it("rejects summaries that aren't what the browser makes", async () => {
    const bad = (over: Record<string, unknown>) => code(saveCrawlerUpload(db, w.actor, w.access, w.websiteId, { name: "x", summary: { ...summary, ...over } }));
    expect(await bad({ version: 2 })).toBe("invalid_input");
    expect(await bad({ bots: [{ ...summary.bots[0]!, id: "evilbot" }] })).toBe("invalid_input");
    expect(await bad({ bots: [summary.bots[0], summary.bots[0]] })).toBe("invalid_input");
    expect(await bad({ firstDay: "2026-02-30" })).toBe("invalid_input");
    expect(await bad({ aiRequests: summary.requests + 1 })).toBe("invalid_input");
    expect(await bad({ requests: -1 })).toBe("invalid_input");
    expect(await bad({ errorPages: [{ path: "x".repeat(5000), status: 404, n: 1, bots: [] }] })).toBe("invalid_input");
    expect(await bad({ extra: "<script>" })).toBe("ok"); // unknown keys are dropped, not stored
    const stored = await tenant(db, w.orgId, (tx) => tx.q<{ summary: Record<string, unknown> }>(`select summary from geo_crawler_uploads`));
    expect(stored.every((s) => !("extra" in s.summary))).toBe(true);
    const empty = summarizeLog("nothing useful\n");
    expect(await code(saveCrawlerUpload(db, w.actor, w.access, w.websiteId, { name: "x", summary: empty }))).toBe("invalid_input");
    expect(await code(saveCrawlerUpload(db, w.actor, w.access, w.websiteId, { name: " ", summary }))).toBe("invalid_input");
  });

  it("lets viewers read but not add or delete", async () => {
    const v = await w.viewer();
    expect((await crawlerReport(db, v.actor, v.access, w.websiteId)).uploads.length).toBeGreaterThan(0);
    expect(await code(saveCrawlerUpload(db, v.actor, v.access, w.websiteId, { name: "x", summary }))).toBe("forbidden");
    expect(await code(deleteCrawlerUpload(db, v.actor, v.access, w.websiteId, id))).toBe("forbidden");
  });

  it("keeps logs to their own workspace (app and database)", async () => {
    expect(await code(crawlerReport(db, other.actor, other.access, w.websiteId))).toBe("not_found");
    expect(await code(crawlerReport(db, other.actor, other.access, other.websiteId, id))).toBe("not_found");
    expect(await code(deleteCrawlerUpload(db, other.actor, other.access, other.websiteId, id))).toBe("not_found");
    const seen = await tenant(db, other.orgId, (tx) => tx.one<{ n: number }>(`select count(*)::int as n from geo_crawler_uploads`));
    expect(seen.n).toBe(0);
  });

  it("caps logs per website and deletes", async () => {
    const have = (await crawlerReport(db, w.actor, w.access, w.websiteId)).uploads.length;
    await asOwner(
      w.orgId,
      `insert into geo_crawler_uploads (organization_id, website_id, name) select $1, $2, 'filler ' || g from generate_series(1, $3::int) g`,
      [w.orgId, w.websiteId, MAX_CRAWLER_UPLOADS - have]
    );
    expect(await code(saveCrawlerUpload(db, w.actor, w.access, w.websiteId, { name: "one too many", summary }))).toBe("limit_reached");
    await deleteCrawlerUpload(db, w.actor, w.access, w.websiteId, id);
    expect(await code(deleteCrawlerUpload(db, w.actor, w.access, w.websiteId, id))).toBe("not_found");
    expect(await code(saveCrawlerUpload(db, w.actor, w.access, w.websiteId, { name: "sample", simulated: true, summary }))).toBe("ok");
    const r = await crawlerReport(db, w.actor, w.access, w.websiteId);
    expect(r.uploads).toHaveLength(MAX_CRAWLER_UPLOADS);
    expect(r.uploads.find((u) => u.name === "sample")?.simulated).toBe(true);
  });
});

/* ─────────────────────────────── AI traffic ─────────────────────────────── */

describe("AI traffic", () => {
  it("says when GA4 isn't linked or hasn't sent data", async () => {
    const r = await aiTrafficReport(db, w.actor, w.access, w.websiteId);
    expect(r).toMatchObject({ hasData: false, ga4: { linked: false } });
  });

  it("splits sessions by assistant, compares with the previous period and lists landing pages", async () => {
    const rows: [string, string, string, number, number, number][] = [
      // date, source, landing page, sessions, engaged, key events
      ["2026-12-14", "chatgpt.com", "/pricing", 10, 8, 2],
      ["2026-12-13", "chatgpt.com", "/blog/a", 4, 2, 0],
      ["2026-12-13", "perplexity", "/pricing", 3, 3, 1],
      ["2026-12-12", "claude.ai", "/about", 2, 1, 0],
      ["2026-12-14", "google", "/", 100, 60, 5],
      ["2026-12-14", "(direct)", "/", 50, 20, 1],
      ["2026-12-14", "notchatgpt.com", "/", 7, 1, 0],
      // Previous 7-day period.
      ["2026-12-05", "chatgpt.com", "/pricing", 5, 4, 1],
      ["2026-12-05", "google", "/", 80, 40, 3]
    ];
    for (const [date, source, page, s, e, k] of rows)
      await asOwner(
        w.orgId,
        `insert into ga4_daily (organization_id, website_id, date, source, medium, landing_page, campaign, sessions, engaged_sessions, key_events)
         values ($1, $2, $3, $4, 'referral', $5, '(not set)', $6, $7, $8)`,
        [w.orgId, w.websiteId, date, source, page, s, e, k]
      );
    const r = await aiTrafficReport(db, w.actor, w.access, w.websiteId, "7d");
    expect(r.hasData).toBe(true);
    expect(r.range).toEqual({ start: "2026-12-08", end: "2026-12-14", days: 7 });
    expect(r.ai).toEqual({ sessions: 19, engagedSessions: 14, keyEvents: 3 });
    expect(r.all).toEqual({ sessions: 176, engagedSessions: 95, keyEvents: 9 });
    expect(r.previous).toEqual({ all: { sessions: 85, engagedSessions: 44, keyEvents: 4 }, ai: { sessions: 5, engagedSessions: 4, keyEvents: 1 } });
    expect(r.assistants.map((a) => [a.name, a.sessions, a.sources])).toEqual([
      ["ChatGPT", 14, ["chatgpt.com"]],
      ["Perplexity", 3, ["perplexity"]],
      ["Claude", 2, ["claude.ai"]]
    ]);
    expect(r.series).toHaveLength(7);
    expect(r.series.at(-1)).toEqual({ date: "2026-12-14", ai: 10, all: 167, byAssistant: { ChatGPT: 10 } });
    expect(r.series.find((d) => d.date === "2026-12-13")).toMatchObject({ ai: 7, byAssistant: { ChatGPT: 4, Perplexity: 3 } });
    expect(r.landingPages.map((p) => [p.page, p.sessions, p.top])).toEqual([
      ["/pricing", 13, "ChatGPT"],
      ["/blog/a", 4, "ChatGPT"],
      ["/about", 2, "Claude"]
    ]);
  });

  it("is invisible to other workspaces", async () => {
    expect(await code(aiTrafficReport(db, other.actor, other.access, w.websiteId))).toBe("not_found");
    expect((await aiTrafficReport(db, other.actor, other.access, other.websiteId)).hasData).toBe(false);
  });
});

/* ─────────────────────────────── Paid plan ──────────────────────────────── */

describe("AI visibility is a paid section", () => {
  it("refuses a workspace on a free plan, in the service itself", async () => {
    const free = await makeWorkspace("Tech Free");
    await asOwner(free.orgId, `update subscriptions set plan_id = 'agency_free' where organization_id = $1`, [free.orgId]);
    expect(await code(aiReadinessReport(db, free.actor, free.access, free.websiteId))).toBe("upgrade_required");
    expect(await code(crawlerReport(db, free.actor, free.access, free.websiteId))).toBe("upgrade_required");
    expect(await code(saveCrawlerUpload(db, free.actor, free.access, free.websiteId, { name: "x", summary: summarizeLog(sampleLog("2026-12-14", 3, 120)) }))).toBe("upgrade_required");
    // The same workspace on a paid plan is let in.
    await asOwner(free.orgId, `update subscriptions set plan_id = 'agency' where organization_id = $1`, [free.orgId]);
    expect(await code(crawlerReport(db, free.actor, free.access, free.websiteId))).toBe("ok");
  });
});
