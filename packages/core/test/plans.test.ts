import { afterAll, describe, expect, it } from "vitest";
import { withContext } from "@sge/db";
import {
  addKeywords,
  addWebsite,
  analyzePage,
  AppError,
  auditIssuesCsv,
  consumeUsage,
  createClient,
  ensurePersonalWorkspace,
  getAudit,
  getAuditIssues,
  getCrawl,
  inviteMember,
  listAudits,
  listCwv,
  listKeywords,
  listOnpage,
  planAccess,
  requestCwv,
  salesEmail,
  searchPerformance,
  setApiKey,
  setAuditSchedule,
  startAudit,
  trafficOverview,
  upgradeMessage,
  usageSummary
} from "../src/index";
import { accessFor, closeAll, db, makeAgency, makeUser, owner, ownerInTenant } from "./helpers";

afterAll(closeAll);

async function codeOf(p: Promise<unknown>) {
  return p.then(() => "ok", (e) => (e instanceof AppError ? e.code : `unexpected: ${(e as Error).message}`));
}

describe("plans and limits", () => {
  it("new workspaces get the default plan for their type", async () => {
    const u = await makeUser();
    const personal = await ensurePersonalWorkspace(db, u, "Pat");
    const s = await usageSummary(db, u, await accessFor(u.userId, personal.slug));
    expect(s.planId).toBe("free");
    expect(s.lines.find((l) => l.key === "websites")).toMatchObject({ used: 0, limit: 1 });

    const a = await makeAgency({ plan: "agency_free" });
    expect((await usageSummary(db, a.owner, a.ownerAccess)).planId).toBe("agency_free");
  });

  it("enforces the website limit (free plan: 1)", async () => {
    const u = await makeUser();
    const ws = await ensurePersonalWorkspace(db, u, "Pat");
    const access = await accessFor(u.userId, ws.slug);
    expect(await codeOf(addWebsite(db, u, access, { url: "first-site.com" }))).toBe("ok");
    expect(await codeOf(addWebsite(db, u, access, { url: "second-site.com" }))).toBe("limit_reached");
  });

  it("enforces client and member limits, counting pending invitations", async () => {
    const a = await makeAgency({ plan: "agency_free" }); // 3 clients, 3 members
    for (const n of [1, 2, 3]) await createClient(db, a.owner, a.ownerAccess, { name: `Client ${n}` });
    expect(await codeOf(createClient(db, a.owner, a.ownerAccess, { name: "Client 4" }))).toBe("limit_reached");

    await inviteMember(db, a.owner, a.ownerAccess, { email: "p1@example.test", role: "viewer" });
    await inviteMember(db, a.owner, a.ownerAccess, { email: "p2@example.test", role: "viewer" });
    expect(await codeOf(inviteMember(db, a.owner, a.ownerAccess, { email: "p3@example.test", role: "viewer" }))).toBe("limit_reached");
  });

  it("concurrent requests can't exceed a limit", async () => {
    const u = await makeUser();
    const ws = await ensurePersonalWorkspace(db, u, "Racer");
    const access = await accessFor(u.userId, ws.slug);
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) => codeOf(addWebsite(db, u, access, { url: `race-${i}.com` })))
    );
    expect(results.filter((r) => r === "ok")).toHaveLength(1);
    expect(results.filter((r) => r === "limit_reached")).toHaveLength(5);
  });

  it("per-workspace overrides change the effective limit", async () => {
    const u = await makeUser();
    const ws = await ensurePersonalWorkspace(db, u, "Comped");
    await ownerInTenant(ws.id, `UPDATE subscriptions SET overrides = '{"websites": 3}' WHERE organization_id = $1`, [ws.id]);
    const access = await accessFor(u.userId, ws.slug);
    for (const d of ["a-one.com", "a-two.com", "a-three.com"]) await addWebsite(db, u, access, { url: d });
    expect(await codeOf(addWebsite(db, u, access, { url: "a-four.com" }))).toBe("limit_reached");
  });

  it("metered usage is atomic and capped per month", async () => {
    const a = await makeAgency({ plan: "agency_free" }); // 2,000 pages / month
    const consume = (n: number) =>
      withContext(db, { organizationId: a.ws.id, userId: a.owner.userId }, (tx) => consumeUsage(tx, a.ws.id, "pages_crawled_month", n));
    const results = await Promise.all(Array.from({ length: 10 }, () => consume(300)));
    expect(results.filter(Boolean)).toHaveLength(6); // 6 × 300 = 1,800 ≤ 2,000; the 7th would exceed
    expect(await consume(200)).toBe(true); // exactly 2,000
    expect(await consume(1)).toBe(false);
    const line = (await usageSummary(db, a.owner, a.ownerAccess)).lines.find((l) => l.key === "pages_crawled_month");
    expect(line).toMatchObject({ used: 2000, limit: 2000, metered: true });
  });

  it("plan and subscription rows can't be changed by the app role", async () => {
    const a = await makeAgency();
    const err = await withContext(db, { organizationId: a.ws.id }, (tx) =>
      tx.execute(`update subscriptions set plan_id = 'agency' where organization_id = '${a.ws.id}'` as never)
    ).then(() => null, (e) => e);
    expect(err).not.toBeNull();
  });

  it("only owners and admins can see usage", async () => {
    const a = await makeAgency();
    const m = await a.addMember("manager");
    expect(await codeOf(usageSummary(db, m, m.access))).toBe("forbidden");
  });
});

describe("paid sections", () => {
  it("only the free default plans are without full access", async () => {
    const { rows } = await owner.query<{ id: string; full: boolean }>(`SELECT id, coalesce((features ->> 'full_access')::boolean, false) AS full FROM plans`);
    const by = Object.fromEntries(rows.map((r) => [r.id, r.full]));
    expect(by).toMatchObject({ free: false, agency_free: false, pro: true, agency: true });
    expect(rows.filter((r) => !r.full).map((r) => r.id).sort()).toEqual(["agency_free", "free"]);
  });

  it("a free workspace gets its first website and a basic audit, and nothing more", async () => {
    const u = await makeUser();
    const ws = await ensurePersonalWorkspace(db, u, "Free Fiona");
    const access = await accessFor(u.userId, ws.slug);
    expect(await planAccess(db, u, access)).toEqual({ planId: "free", planName: "Free", fullAccess: false });

    // The basic audit: start it, read its summary and the list of audits. Crawl progress comes without the page list.
    const w = await addWebsite(db, u, access, { url: "free-fiona.com" });
    const a = await startAudit(db, u, access, w.id);
    expect((await getAudit(db, u, access, a.id)).audit.id).toBe(a.id);
    expect(await listAudits(db, u, access, w.id)).toHaveLength(1);
    expect(await getCrawl(db, u, access, a.crawlId)).toMatchObject({ pages: [], pagesLocked: true });

    // Everything else is refused in the service itself, whatever the UI shows.
    const refused: [string, () => Promise<unknown>][] = [
      ["issue pages", () => getAuditIssues(db, u, access, a.id, "missing_title")],
      ["issues CSV", () => auditIssuesCsv(db, u, access, a.id)],
      ["audit schedule", () => setAuditSchedule(db, u, access, w.id, "weekly")],
      ["Core Web Vitals", () => listCwv(db, u, access, w.id)],
      ["Core Web Vitals run", () => requestCwv(db, u, access, w.id)],
      ["keywords", () => listKeywords(db, u, access, w.id)],
      ["add keywords", () => addKeywords(db, u, access, w.id, [{ keyword: "seo audit" }])],
      ["search performance", () => searchPerformance(db, u, access, w.id, "28d")],
      ["traffic", () => trafficOverview(db, u, access, w.id, "28d")],
      ["on-page list", () => listOnpage(db, u, access, w.id)],
      ["on-page analysis", () => analyzePage(db, u, access, { websiteId: w.id, url: "/", keyword: "seo audit" })],
      ["API keys", () => setApiKey(db, u, access, "psi", "AIzaSyD-test-key-0123456789abcdefghij")]
    ];
    for (const [what, call] of refused) expect(await codeOf(call()), what).toBe("upgrade_required");
    const err = await getAuditIssues(db, u, access, a.id, "missing_title").catch((e) => e as AppError);
    expect(err).toMatchObject({ status: 402, message: upgradeMessage() });
    expect(upgradeMessage()).toContain(salesEmail());
  });

  it("a paid plan opens every section, and a cancelled subscription closes them again", async () => {
    const u = await makeUser();
    const ws = await ensurePersonalWorkspace(db, u, "Paying Pia");
    await ownerInTenant(ws.id, "UPDATE subscriptions SET plan_id = 'pro' WHERE organization_id = $1", [ws.id]);
    const access = await accessFor(u.userId, ws.slug);
    expect((await planAccess(db, u, access)).fullAccess).toBe(true);
    const w = await addWebsite(db, u, access, { url: "paying-pia.com" });
    const a = await startAudit(db, u, access, w.id);
    expect(await codeOf(listKeywords(db, u, access, w.id))).toBe("ok");
    expect(await codeOf(getAuditIssues(db, u, access, a.id, "missing_title"))).toBe("ok");
    expect(await codeOf(setAuditSchedule(db, u, access, w.id, "weekly"))).toBe("ok");
    expect((await getCrawl(db, u, access, a.crawlId)).pagesLocked).toBe(false);

    await ownerInTenant(ws.id, "UPDATE subscriptions SET status = 'canceled' WHERE organization_id = $1", [ws.id]);
    expect((await planAccess(db, u, access)).fullAccess).toBe(false);
    expect(await codeOf(listKeywords(db, u, access, w.id))).toBe("upgrade_required");
    expect((await getAudit(db, u, access, a.id)).audit.id).toBe(a.id); // the basic audit stays
  });

  it("the sales address comes from SALES_EMAIL only when it is a plain address", () => {
    const before = process.env.SALES_EMAIL;
    try {
      delete process.env.SALES_EMAIL;
      const fallback = salesEmail();
      expect(fallback).toMatch(/^[^\s@]+@[^\s@]+$/);
      process.env.SALES_EMAIL = " sales@example.test ";
      expect(salesEmail()).toBe("sales@example.test");
      for (const bad of ["not an address", "a@b.test?cc=x@y.test", "a@b.test&body=hi", '"><script>@x.test']) {
        process.env.SALES_EMAIL = bad;
        expect(salesEmail(), bad).toBe(fallback);
      }
    } finally {
      if (before === undefined) delete process.env.SALES_EMAIL;
      else process.env.SALES_EMAIL = before;
    }
  });
});
