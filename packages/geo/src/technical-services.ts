// Workspace-facing services for the technical GEO pages: AI readiness (from the
// site audit), AI crawler logs (totals uploaded from the browser) and AI traffic
// (from the GA4 data the Traffic page already syncs).
import { z } from "zod";
import { addDays, AppError, assertId, GA4_BACKFILL_DAYS, isoDate, RANGES, type Actor, type RangeKey, type WorkspaceAccess } from "@sge/core";
import type { Db } from "@sge/db";
import type { AiReadiness, BotVerdict } from "@sge/seo-rules";
import { botById, LOG_LIMITS, validDay, type CrawlerSummary } from "./logs";
import { parse, run, visibleWebsite } from "./service-kit";
import { audit, type SqlTx } from "./sql";
import { aiAssistantFor } from "./traffic";

/* ───────────────────────────── AI readiness ─────────────────────────────── */

export interface ReadinessAudit {
  id: string;
  createdAt: Date;
  finishedAt: Date | null;
  healthScore: number | null;
  pagesAnalyzed: number;
  ai: AiReadiness | null;
}

export interface ReadinessReport {
  website: { id: string; domain: string };
  /** The chosen audit, else the newest completed one. */
  audit: ReadinessAudit | null;
  /** Completed audits, newest first, with their AI readiness score when they have one. */
  history: { id: string; createdAt: Date; score: number | null }[];
  /** An audit still in progress, if any. */
  running: { id: string; status: string } | null;
}

const readinessOf = (v: unknown): AiReadiness | null =>
  v && typeof v === "object" && (v as { version?: unknown }).version === 1 && Array.isArray((v as { checks?: unknown }).checks) ? (v as AiReadiness) : null;

export async function aiReadinessReport(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string, auditId?: string | null): Promise<ReadinessReport> {
  if (auditId) assertId(auditId, "Audit");
  return run(db, actor, access, "workspace.view", async (tx) => {
    const w = await visibleWebsite(tx, websiteId);
    const rows = await tx.q<{ id: string; status: string; created_at: Date; finished_at: Date | null; health_score: number | null; pages_analyzed: number; ai: unknown }>(
      `select id, status, created_at, finished_at, health_score, pages_analyzed, summary->'ai' as ai
       from audits where website_id = $1 order by created_at desc limit 20`,
      [websiteId]
    );
    const done = rows.filter((r) => r.status === "completed");
    const chosen = auditId ? done.find((r) => r.id === auditId) : done[0];
    if (auditId && !chosen) throw new AppError("not_found", "Audit not found");
    const active = rows.find((r) => ["crawling", "checking_links", "analyzing"].includes(r.status));
    return {
      website: { id: w.id, domain: w.domain },
      audit: chosen
        ? { id: chosen.id, createdAt: chosen.created_at, finishedAt: chosen.finished_at, healthScore: chosen.health_score, pagesAnalyzed: chosen.pages_analyzed, ai: readinessOf(chosen.ai) }
        : null,
      history: done.map((r) => ({ id: r.id, createdAt: r.created_at, score: readinessOf(r.ai)?.score ?? null })),
      running: active ? { id: active.id, status: active.status } : null
    };
  });
}

/** The robots.txt verdict per bot from the newest audit that has one. */
async function latestBotVerdicts(tx: SqlTx, websiteId: string) {
  const row = await tx.maybe<{ id: string; created_at: Date; ai: unknown }>(
    `select id, created_at, summary->'ai' as ai from audits
     where website_id = $1 and status = 'completed' and summary ? 'ai'
     order by created_at desc limit 1`,
    [websiteId]
  );
  const ai = readinessOf(row?.ai);
  return ai && row ? { auditId: row.id, at: row.created_at, bots: ai.bots } : null;
}

/* ───────────────────────────── AI crawler logs ──────────────────────────── */

export const MAX_CRAWLER_UPLOADS = 50;

const Count = z.number().int().min(0).max(1e12);
const Day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => validDay(Number(d.slice(0, 4)), Number(d.slice(5, 7)), Number(d.slice(8, 10))) === d, "Invalid date in the log summary");
const Path = z.string().max(310);
const StatusMix = z.object({ "2xx": Count, "3xx": Count, "4xx": Count, "5xx": Count });
const ErrorPathS = z.object({ path: Path, status: z.number().int().min(400).max(599), n: Count });
const BotId = z.string().refine((id) => botById(id) !== null && botById(id)!.logs !== null, "Unknown bot in the log summary");

const SummarySchema = z
  .object({
    version: z.literal(1),
    format: z.enum(["combined", "common", "json", "w3c", "mixed", "unknown"]),
    lines: Count,
    skipped: Count,
    requests: Count,
    aiRequests: Count,
    searchRequests: Count,
    firstDay: Day.nullable(),
    lastDay: Day.nullable(),
    bots: z
      .array(
        z.object({
          id: BotId,
          requests: Count,
          firstDay: Day.nullable(),
          lastDay: Day.nullable(),
          status: StatusMix,
          topPaths: z.array(z.object({ path: Path, n: Count })).max(LOG_LIMITS.topPaths),
          errorPaths: z.array(ErrorPathS).max(LOG_LIMITS.errorPaths)
        })
      )
      .max(30),
    daily: z.array(z.object({ date: Day, counts: z.record(z.string().max(40), Count) })).max(LOG_LIMITS.dailyKept),
    status: StatusMix,
    errorPages: z.array(ErrorPathS.extend({ bots: z.array(z.string().max(40)).max(20) })).max(LOG_LIMITS.errorPages),
    truncated: z.boolean()
  })
  .refine((s) => s.aiRequests + s.searchRequests <= s.requests && s.requests + s.skipped <= s.lines, "The log summary doesn't add up")
  .refine((s) => new Set(s.bots.map((b) => b.id)).size === s.bots.length, "The log summary lists a bot twice");

const UploadInput = z.object({
  name: z.string().trim().min(1, "Give the log a name").max(120, "Keep the name under 120 characters"),
  simulated: z.boolean().default(false),
  summary: z.unknown()
});

export interface CrawlerUploadRow {
  id: string;
  name: string;
  simulated: boolean;
  format: string;
  requests: number;
  aiRequests: number;
  searchRequests: number;
  firstDay: string | null;
  lastDay: string | null;
  createdAt: Date;
}

const UPLOAD_COLUMNS = `id, name, simulated, format, requests, ai_requests as "aiRequests", search_requests as "searchRequests",
  first_day::text as "firstDay", last_day::text as "lastDay", created_at as "createdAt"`;

export async function saveCrawlerUpload(
  db: Db,
  actor: Actor,
  access: WorkspaceAccess,
  websiteId: string,
  input: { name: string; simulated?: boolean; summary: unknown }
): Promise<{ id: string }> {
  const { name, simulated } = parse(UploadInput, input);
  const parsed = SummarySchema.safeParse(input.summary);
  if (!parsed.success) throw new AppError("invalid_input", parsed.error.issues[0]?.message ?? "The log summary isn't valid. Reload the page and try again.");
  const s = parsed.data as CrawlerSummary;
  if (JSON.stringify(s).length > 400_000) throw new AppError("invalid_input", "The log summary is too large.");
  if (!s.requests) throw new AppError("invalid_input", "No requests were found in this file. Check it's a web server access log.");
  return run(db, actor, access, "work.run", async (tx) => {
    await visibleWebsite(tx, websiteId);
    const n = await tx.one<{ n: number }>(`select count(*)::int as n from geo_crawler_uploads where website_id = $1`, [websiteId]);
    if (n.n >= MAX_CRAWLER_UPLOADS) throw new AppError("limit_reached", `Up to ${MAX_CRAWLER_UPLOADS} logs per website. Delete old ones first.`);
    const row = await tx.one<{ id: string }>(
      `insert into geo_crawler_uploads
         (organization_id, website_id, name, simulated, format, lines, requests, ai_requests, search_requests, first_day, last_day, summary, created_by_user_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) returning id`,
      [tx.orgId, websiteId, name, simulated, s.format, s.lines, s.requests, s.aiRequests, s.searchRequests, s.firstDay, s.lastDay, JSON.stringify(s), actor.userId]
    );
    await audit(tx, tx.orgId, "user", actor.userId, "geo.crawler_log_added", "website", websiteId, { upload_id: row.id, requests: s.requests, ai_requests: s.aiRequests, simulated });
    return row;
  });
}

export interface CrawlerReport {
  uploads: CrawlerUploadRow[];
  upload: (CrawlerUploadRow & { summary: CrawlerSummary }) | null;
  /** robots.txt verdicts from the newest audit with AI readiness, by bot id. */
  robots: { auditId: string; at: Date; bots: Record<string, BotVerdict> } | null;
}

export async function crawlerReport(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string, uploadId?: string | null): Promise<CrawlerReport> {
  if (uploadId) assertId(uploadId, "Log");
  return run(db, actor, access, "workspace.view", async (tx) => {
    await visibleWebsite(tx, websiteId);
    const uploads = await tx.q<CrawlerUploadRow>(`select ${UPLOAD_COLUMNS} from geo_crawler_uploads where website_id = $1 order by created_at desc, id`, [websiteId]);
    const chosen = uploadId ? uploads.find((u) => u.id === uploadId) : uploads[0];
    if (uploadId && !chosen) throw new AppError("not_found", "Log not found");
    const upload = chosen
      ? { ...chosen, summary: (await tx.one<{ summary: CrawlerSummary }>(`select summary from geo_crawler_uploads where id = $1`, [chosen.id])).summary }
      : null;
    const v = await latestBotVerdicts(tx, websiteId);
    return { uploads, upload, robots: v ? { auditId: v.auditId, at: v.at, bots: Object.fromEntries(v.bots.map((b) => [b.id, b])) } : null };
  });
}

export async function deleteCrawlerUpload(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string, uploadId: string): Promise<void> {
  assertId(uploadId, "Log");
  await run(db, actor, access, "work.run", async (tx) => {
    await visibleWebsite(tx, websiteId);
    const gone = await tx.maybe<{ id: string }>(`delete from geo_crawler_uploads where id = $1 and website_id = $2 returning id`, [uploadId, websiteId]);
    if (!gone) throw new AppError("not_found", "Log not found");
    await audit(tx, tx.orgId, "user", actor.userId, "geo.crawler_log_deleted", "website", websiteId, { upload_id: uploadId });
  });
}

/* ───────────────────────────── AI traffic ───────────────────────────────── */

export const AI_TRAFFIC_RANGES = { "7d": "7 days", "28d": "28 days", "3m": "90 days" } as const;
export type AiTrafficRange = keyof typeof AI_TRAFFIC_RANGES;
export const parseAiTrafficRange = (v: unknown): AiTrafficRange => (typeof v === "string" && v in AI_TRAFFIC_RANGES ? (v as AiTrafficRange) : "28d");

export interface TrafficSums {
  sessions: number;
  engagedSessions: number;
  keyEvents: number;
}

export interface AiTrafficReport {
  ga4: { linked: boolean; propertyName: string | null; error: string | null };
  hasData: boolean;
  range: { start: string; end: string; days: number };
  all: TrafficSums;
  ai: TrafficSums;
  previous: { all: TrafficSums; ai: TrafficSums } | null;
  assistants: ({ name: string; sources: string[] } & TrafficSums)[];
  series: { date: string; ai: number; all: number; byAssistant: Record<string, number> }[];
  landingPages: ({ page: string; top: string } & TrafficSums)[];
}

const zero = (): TrafficSums => ({ sessions: 0, engagedSessions: 0, keyEvents: 0 });
const addTo = (a: TrafficSums, r: { sessions: number; engaged: number; key_events: number }) => {
  a.sessions += r.sessions;
  a.engagedSessions += r.engaged;
  a.keyEvents += r.key_events;
};

export async function aiTrafficReport(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string, range: AiTrafficRange = "28d"): Promise<AiTrafficReport> {
  return run(db, actor, access, "workspace.view", async (tx) => {
    await visibleWebsite(tx, websiteId);
    const g = await tx.maybe<{ ga4_property: string | null; ga4_property_name: string | null; ga4_error: string | null }>(
      `select ga4_property, ga4_property_name, ga4_error from website_google where website_id = $1`,
      [websiteId]
    );
    const ga4 = { linked: !!g?.ga4_property, propertyName: g?.ga4_property_name ?? null, error: g?.ga4_error ?? null };
    const last = await tx.maybe<{ d: string | null }>(`select max(date)::text as d from ga4_daily where website_id = $1`, [websiteId]);
    const days = Math.min(RANGES[range as RangeKey], GA4_BACKFILL_DAYS);
    const end = last?.d ?? isoDate(new Date(Date.now() - 86_400_000));
    const start = addDays(end, 1 - days);
    const prevEnd = addDays(start, -1);
    const prevStart = addDays(prevEnd, 1 - days);
    const empty: AiTrafficReport = { ga4, hasData: false, range: { start, end, days }, all: zero(), ai: zero(), previous: null, assistants: [], series: [], landingPages: [] };
    if (!last?.d) return empty;

    const bySource = await tx.q<{ source: string; cur: boolean; sessions: number; engaged: number; key_events: number }>(
      `select source, date >= $2::date as cur, sum(sessions)::int as sessions, sum(engaged_sessions)::int as engaged, coalesce(sum(key_events), 0)::float8 as key_events
       from ga4_daily where website_id = $1 and date between $3::date and $4::date group by source, cur`,
      [websiteId, start, prevStart, end]
    );
    const all = zero();
    const ai = zero();
    const prevAll = zero();
    const prevAi = zero();
    let prevRows = 0;
    const assistants = new Map<string, { name: string; sources: Set<string> } & TrafficSums>();
    const aiSources = new Set<string>();
    for (const r of bySource) {
      const who = aiAssistantFor(r.source);
      if (r.cur) {
        addTo(all, r);
        if (!who) continue;
        addTo(ai, r);
        aiSources.add(r.source);
        let a = assistants.get(who);
        if (!a) assistants.set(who, (a = { name: who, sources: new Set(), ...zero() }));
        addTo(a, r);
        a.sources.add(r.source);
      } else {
        prevRows++;
        addTo(prevAll, r);
        if (who) addTo(prevAi, r);
      }
    }

    const sources = [...aiSources];
    const series = new Map<string, AiTrafficReport["series"][number]>();
    for (let d = start; d <= end; d = addDays(d, 1)) series.set(d, { date: d, ai: 0, all: 0, byAssistant: {} });
    const totals = await tx.q<{ date: string; sessions: number }>(
      `select date::text as date, sum(sessions)::int as sessions from ga4_daily
       where website_id = $1 and date between $2::date and $3::date group by date`,
      [websiteId, start, end]
    );
    for (const r of totals) {
      const p = series.get(r.date);
      if (p) p.all = r.sessions;
    }
    const aiDaily = sources.length
      ? await tx.q<{ date: string; source: string; sessions: number }>(
          `select date::text as date, source, sum(sessions)::int as sessions from ga4_daily
           where website_id = $1 and date between $2::date and $3::date and source = any($4::text[]) group by date, source`,
          [websiteId, start, end, sources]
        )
      : [];
    for (const r of aiDaily) {
      const p = series.get(r.date);
      const who = aiAssistantFor(r.source);
      if (!p || !who) continue;
      p.ai += r.sessions;
      p.byAssistant[who] = (p.byAssistant[who] ?? 0) + r.sessions;
    }

    const pages = sources.length
      ? await tx.q<{ page: string; source: string; sessions: number; engaged: number; key_events: number }>(
          `select landing_page as page, source, sum(sessions)::int as sessions, sum(engaged_sessions)::int as engaged, coalesce(sum(key_events), 0)::float8 as key_events
           from ga4_daily where website_id = $1 and date between $2::date and $3::date and source = any($4::text[])
           group by landing_page, source`,
          [websiteId, start, end, sources]
        )
      : [];
    const byPage = new Map<string, { page: string; per: Map<string, number> } & TrafficSums>();
    for (const r of pages) {
      let p = byPage.get(r.page);
      if (!p) byPage.set(r.page, (p = { page: r.page, per: new Map(), ...zero() }));
      addTo(p, r);
      const who = aiAssistantFor(r.source)!;
      p.per.set(who, (p.per.get(who) ?? 0) + r.sessions);
    }

    return {
      ga4,
      hasData: true,
      range: { start, end, days },
      all,
      ai,
      previous: prevRows ? { all: prevAll, ai: prevAi } : null,
      assistants: [...assistants.values()]
        .map((a) => ({ ...a, sources: [...a.sources].sort() }))
        .sort((a, b) => b.sessions - a.sessions || a.name.localeCompare(b.name)),
      series: [...series.values()],
      landingPages: [...byPage.values()]
        .sort((a, b) => b.sessions - a.sessions || a.page.localeCompare(b.page))
        .slice(0, 25)
        .map(({ per, ...p }) => ({ ...p, top: [...per].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? "" }))
    };
  });
}
