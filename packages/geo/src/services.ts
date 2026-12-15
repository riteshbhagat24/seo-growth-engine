/**
 * Workspace-facing API for the web app. Every call re-reads the member's role
 * in its own transaction (`inWorkspace`), so RLS limits it to the member's
 * client scope, checks the permission, and turns failures into AppErrors.
 */
import { ZodError, z } from "zod";
import { AppError, assertId, inWorkspace, isUniqueViolation, requireAction, type Action, type Actor, type Member, type WorkspaceAccess } from "@sge/core";
import type { Db } from "@sge/db";
import { CLAUDE_MODELS, ENGINE_IDS, ENGINES, isEngineId, type EngineId } from "./engines";
import { ALERT_RULES, ALERT_TYPES, checkWithHistory, isAlertType, loadAlertRules, type AlertRule, type AlertSeverity, type AlertType } from "./alerts";
import type { ScanData } from "./metrics";
import {
  budgetState,
  connectedProviders,
  createScan,
  estimateScan,
  GEO_SCHEDULE_JOB,
  loadEntities,
  loadScanData,
  loadSettings,
  ScanRefused,
  scanEngines,
  SCHEDULE_MINUTES,
  type Budget,
  type GeoSettings,
  type ScanEstimate
} from "./scans";
import { audit, NotFoundError, SqlTx } from "./sql";
import type { Entity } from "./types";
import { cleanDomain, countryCode, splitList } from "./util";

export const MAX_PROMPTS = 50;
export const MAX_COMPETITORS = 10;
export const PROMPT_STAGES = ["discovery", "consideration", "comparison", "brand"] as const;

function toAppError(e: unknown): unknown {
  if (e instanceof AppError) return e;
  if (e instanceof ScanRefused) return new AppError("conflict", e.message);
  if (e instanceof NotFoundError) return new AppError("not_found", "Not found");
  if (e instanceof ZodError) return new AppError("invalid_input", e.issues[0]?.message ?? "Invalid input");
  if (isUniqueViolation(e, "geo_scans_one_running_uq")) return new AppError("conflict", "A scan is already running for this website.");
  if (isUniqueViolation(e)) return new AppError("conflict", "That already exists");
  return e;
}

/** Schema parse whose failures become user-facing AppErrors (the schemas carry the wording). */
function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  try {
    return schema.parse(value);
  } catch (e) {
    throw toAppError(e);
  }
}

async function run<T>(db: Db, actor: Actor, access: WorkspaceAccess, action: Action, fn: (tx: SqlTx, member: Member) => Promise<T>): Promise<T> {
  try {
    return await inWorkspace(db, actor, access, async (tx, member) => {
      requireAction(member.role, action);
      return fn(new SqlTx(tx, access.workspace.id), member);
    });
  } catch (e) {
    throw toAppError(e);
  }
}

async function visibleWebsite(tx: SqlTx, websiteId: string) {
  assertId(websiteId, "Website");
  const w = await tx.maybe<{ id: string; domain: string; display_name: string | null }>(`select id, domain, display_name from websites where id = $1`, [websiteId]);
  if (!w) throw new AppError("not_found", "Website not found");
  return w;
}

/* ─────────────────────────────── Overview data ─────────────────────────────── */

export interface ScanRow {
  id: string;
  status: "running" | "done" | "failed" | "cancelled";
  trigger: "manual" | "schedule";
  engines: EngineId[];
  runs_per_prompt: number;
  total_jobs: number;
  done_jobs: number;
  failed_jobs: number;
  cost_usd: number;
  simulated: boolean;
  error: string | null;
  created_at: Date;
  finished_at: Date | null;
}

export interface EngineStatus {
  engine: EngineId;
  label: string;
  provider: string;
  chosen: boolean;
  connected: boolean;
}

export interface GeoHome {
  website: { id: string; domain: string; name: string };
  settings: GeoSettings | null;
  budget: Budget;
  engines: EngineStatus[];
  prompts: number;
  competitors: number;
  scans: ScanRow[];
  running: ScanRow | null;
  /** What the next scan would ask and roughly cost. */
  next: { engines: EngineId[]; estimate: ScanEstimate } | null;
  scoring: "claude" | "rules";
}

export async function geoHome(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string): Promise<GeoHome> {
  return run(db, actor, access, "workspace.view", async (tx) => {
    const site = await visibleWebsite(tx, websiteId);
    const settings = await loadSettings(tx, websiteId);
    const connected = await connectedProviders(tx);
    const counts = await tx.one<{ prompts: number; competitors: number }>(
      `select (select count(*) from geo_prompts where website_id = $1 and active) as prompts,
              (select count(*) from geo_competitors where website_id = $1 and active) as competitors`,
      [websiteId]
    );
    const scans = await tx.q<ScanRow>(`select * from geo_scans where website_id = $1 order by created_at desc limit 30`, [websiteId]);
    const engines = settings ? scanEngines(settings, connected) : [];
    const claudeScoring = settings?.scoring === "auto" && connected.has("anthropic") && settings.mode === "live";
    return {
      website: { id: site.id, domain: site.domain, name: site.display_name || site.domain },
      settings,
      budget: await budgetState(tx),
      engines: ENGINE_IDS.map((e) => ({
        engine: e,
        label: ENGINES[e].label,
        provider: ENGINES[e].provider,
        chosen: settings ? settings.engines.includes(e) : true,
        connected: connected.has(ENGINES[e].keyProvider)
      })),
      prompts: counts.prompts,
      competitors: counts.competitors,
      scans,
      running: scans.find((s) => s.status === "running") ?? null,
      next: settings && engines.length && counts.prompts ? { engines, estimate: estimateScan(settings, counts.prompts, engines, claudeScoring) } : null,
      scoring: claudeScoring ? "claude" : "rules"
    };
  });
}

/* ─────────────────────────────── Scan reports ─────────────────────────────── */

export interface PromptInfo {
  id: string;
  text: string;
  stage: string | null;
  active: boolean;
}

export interface ScanReport {
  website: { id: string; domain: string; name: string };
  settings: GeoSettings;
  entities: Entity[];
  /** Scans with at least one answer, newest first (for the picker). */
  scans: ScanRow[];
  current: ScanRow;
  previous: ScanRow | null;
  data: ScanData;
  previousData: ScanData | null;
  prompts: Map<string, PromptInfo>;
}

/** The chosen scan (latest with answers when not given) and the one before it; null when there is none yet. */
export async function geoScanReport(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string, scanId?: string | null): Promise<ScanReport | null> {
  return run(db, actor, access, "workspace.view", async (tx) => {
    const site = await visibleWebsite(tx, websiteId);
    const settings = await loadSettings(tx, websiteId);
    if (!settings) return null;
    const scans = await tx.q<ScanRow>(
      `select s.* from geo_scans s where s.website_id = $1 and s.done_jobs > 0 order by s.created_at desc limit 60`,
      [websiteId]
    );
    if (!scans.length) return null;
    let index = scanId ? scans.findIndex((s) => s.id === scanId) : 0;
    if (index < 0) index = 0;
    const current = scans[index]!;
    const previous = scans[index + 1] ?? null;
    const data = await loadScanData(tx, current.id);
    const previousData = previous ? await loadScanData(tx, previous.id) : null;
    const promptRows = await tx.q<PromptInfo>(
      `select id, text, stage, active from geo_prompts where website_id = $1 order by created_at, id`,
      [websiteId]
    );
    return {
      website: { id: site.id, domain: site.domain, name: site.display_name || site.domain },
      settings,
      entities: await loadEntities(tx, websiteId, settings),
      scans,
      current,
      previous,
      data,
      previousData,
      prompts: new Map(promptRows.map((p) => [p.id, p]))
    };
  });
}

export interface HistoryPoint {
  scanId: string;
  createdAt: Date;
  simulated: boolean;
  /** Brand visibility overall and per engine (null when that engine wasn't asked). */
  overall: number | null;
  byEngine: Partial<Record<EngineId, number | null>>;
}

/** Brand visibility over the last scans, oldest first. */
export async function geoHistory(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string, limit = 26): Promise<HistoryPoint[]> {
  return run(db, actor, access, "workspace.view", async (tx) => {
    await visibleWebsite(tx, websiteId);
    const rows = await tx.q<{ scan_id: string; created_at: Date; simulated: boolean; engine: EngineId; n: number; hits: number }>(
      `with recent as (
         select id, created_at, simulated from geo_scans where website_id = $1 and done_jobs > 0 order by created_at desc limit $2
       )
       select s.id as scan_id, s.created_at, s.simulated, r.engine, count(*) as n,
              count(*) filter (where m.mentioned) as hits
       from recent s
       join geo_responses r on r.scan_id = s.id and r.status = 'ok'
       left join geo_mentions m on m.response_id = r.id and m.entity_key = 'brand'
       group by s.id, s.created_at, s.simulated, r.engine
       order by s.created_at`,
      [websiteId, limit]
    );
    const points = new Map<string, HistoryPoint & { n: number; hits: number }>();
    for (const r of rows) {
      const p = points.get(r.scan_id) ?? { scanId: r.scan_id, createdAt: r.created_at, simulated: r.simulated, overall: null, byEngine: {}, n: 0, hits: 0 };
      p.byEngine[r.engine] = r.n ? r.hits / r.n : null;
      p.n += r.n;
      p.hits += r.hits;
      points.set(r.scan_id, p);
    }
    return [...points.values()].map(({ n, hits, ...p }) => ({ ...p, overall: n ? hits / n : null }));
  });
}

/* ─────────────────────────────── Answers ─────────────────────────────── */

export interface AnswerFilters {
  scanId: string;
  engine?: string | null;
  promptId?: string | null;
  /** "yes" = brand mentioned, "no" = not mentioned. */
  brand?: "yes" | "no" | null;
  sentiment?: "positive" | "neutral" | "negative" | null;
  status?: "ok" | "error" | null;
  page?: number;
}

export interface AnswerRow {
  id: string;
  engine: EngineId;
  prompt_id: string;
  prompt: string;
  run_index: number;
  status: "pending" | "ok" | "error";
  model: string | null;
  answer: string | null;
  search_queries: string[];
  other_brands: string[];
  analyzer: string | null;
  latency_ms: number | null;
  cost_usd: number;
  error: string | null;
  simulated: boolean;
  answered_at: Date | null;
  mentions: { entity_key: string; mentioned: boolean; rank: number | null; sentiment: string | null; evidence: string | null }[];
  citations: { url: string; domain: string; title: string | null; kind: string; owner_key: string | null }[];
}

export const ANSWERS_PAGE_SIZE = 25;

function answerWhere(f: AnswerFilters): { sql: string; params: unknown[] } {
  const params: unknown[] = [f.scanId];
  const where = ["r.scan_id = $1"];
  if (f.engine && isEngineId(f.engine)) where.push(`r.engine = $${params.push(f.engine)}`);
  if (f.promptId) {
    assertId(f.promptId, "Prompt");
    where.push(`r.prompt_id = $${params.push(f.promptId)}`);
  }
  if (f.status === "ok" || f.status === "error") where.push(`r.status = $${params.push(f.status)}`);
  if (f.brand === "yes" || f.brand === "no") {
    where.push(`${f.brand === "yes" ? "" : "not "}exists (select 1 from geo_mentions m where m.response_id = r.id and m.entity_key = 'brand' and m.mentioned)`);
  }
  if (f.sentiment && ["positive", "neutral", "negative"].includes(f.sentiment)) {
    where.push(`exists (select 1 from geo_mentions m where m.response_id = r.id and m.entity_key = 'brand' and m.sentiment = $${params.push(f.sentiment)})`);
  }
  return { sql: where.join(" and "), params };
}

async function loadAnswers(tx: SqlTx, f: AnswerFilters, limit: number, offset: number): Promise<{ rows: AnswerRow[]; total: number }> {
  const { sql, params } = answerWhere(f);
  const total = await tx.one<{ n: number }>(`select count(*) as n from geo_responses r where ${sql}`, params);
  const rows = await tx.q<Omit<AnswerRow, "mentions" | "citations">>(
    `select r.id, r.engine, r.prompt_id, p.text as prompt, r.run_index, r.status, r.model, r.answer, r.search_queries, r.other_brands,
            r.analyzer, r.latency_ms, r.cost_usd, r.error, r.simulated, r.answered_at
     from geo_responses r join geo_prompts p on p.id = r.prompt_id
     where ${sql} and r.status <> 'pending'
     order by p.created_at, p.id, r.engine, r.run_index
     limit ${Math.max(1, Math.min(limit, 10_000))} offset ${Math.max(0, offset)}`,
    params
  );
  if (!rows.length) return { rows: [], total: total.n };
  const ids = rows.map((r) => r.id);
  const mentions = await tx.q<AnswerRow["mentions"][number] & { response_id: string }>(
    `select response_id, entity_key, mentioned, rank, sentiment, evidence from geo_mentions where response_id = any($1::uuid[])`,
    [ids]
  );
  const citations = await tx.q<AnswerRow["citations"][number] & { response_id: string }>(
    `select response_id, url, domain, title, kind, owner_key from geo_citations where response_id = any($1::uuid[]) order by kind, id`,
    [ids]
  );
  return {
    total: total.n,
    rows: rows.map((r) => ({
      ...r,
      mentions: mentions.filter((m) => m.response_id === r.id),
      citations: citations.filter((c) => c.response_id === r.id)
    }))
  };
}

export async function listAnswers(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string, f: AnswerFilters) {
  assertId(f.scanId, "Scan");
  return run(db, actor, access, "workspace.view", async (tx) => {
    await visibleWebsite(tx, websiteId);
    const scan = await tx.maybe(`select id from geo_scans where id = $1 and website_id = $2`, [f.scanId, websiteId]);
    if (!scan) throw new AppError("not_found", "Scan not found");
    const page = Math.max(1, Math.floor(f.page ?? 1));
    const { rows, total } = await loadAnswers(tx, f, ANSWERS_PAGE_SIZE, (page - 1) * ANSWERS_PAGE_SIZE);
    return { rows, total, page, pages: Math.max(1, Math.ceil(total / ANSWERS_PAGE_SIZE)), entities: await loadEntities(tx, websiteId) };
  });
}

const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? "" : String(v);
  // Stop spreadsheet apps from running cell text as a formula.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** One row per answer: brand and competitor results, citations and cost. */
export async function answersCsv(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string, scanId: string): Promise<string> {
  assertId(scanId, "Scan");
  return run(db, actor, access, "workspace.view", async (tx) => {
    await visibleWebsite(tx, websiteId);
    const scan = await tx.maybe(`select id from geo_scans where id = $1 and website_id = $2`, [scanId, websiteId]);
    if (!scan) throw new AppError("not_found", "Scan not found");
    const entities = await loadEntities(tx, websiteId);
    const { rows } = await loadAnswers(tx, { scanId }, 10_000, 0);
    const head = ["prompt", "engine", "run", "status", "model", "simulated"];
    for (const e of entities) head.push(`${e.name} mentioned`, `${e.name} rank`, `${e.name} sentiment`);
    head.push("cited domains", "searches", "other brands", "cost usd", "answered at", "error", "answer");
    const lines = [head.map(csvCell).join(",")];
    for (const r of rows) {
      const cells: unknown[] = [r.prompt, ENGINES[r.engine]?.label ?? r.engine, r.run_index, r.status, r.model, r.simulated ? "yes" : "no"];
      for (const e of entities) {
        const m = r.mentions.find((x) => x.entity_key === e.key);
        cells.push(m ? (m.mentioned ? "yes" : "no") : "", m?.rank ?? "", m?.sentiment ?? "");
      }
      cells.push(
        [...new Set(r.citations.filter((c) => c.kind === "cited").map((c) => c.domain))].join(" "),
        r.search_queries.join(" | "),
        r.other_brands.join(", "),
        Number(r.cost_usd).toFixed(4),
        r.answered_at ? new Date(r.answered_at).toISOString() : "",
        r.error ?? "",
        r.answer ?? ""
      );
      lines.push(cells.map(csvCell).join(","));
    }
    return `${lines.join("\r\n")}\r\n`;
  });
}

/* ─────────────────────────────── Progress ─────────────────────────────── */

export async function scanProgress(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string, scanId: string) {
  assertId(scanId, "Scan");
  return run(db, actor, access, "workspace.view", async (tx) => {
    const s = await tx.maybe<Pick<ScanRow, "status" | "total_jobs" | "done_jobs" | "failed_jobs" | "cost_usd">>(
      `select status, total_jobs, done_jobs, failed_jobs, cost_usd from geo_scans where id = $1 and website_id = $2`,
      [scanId, websiteId]
    );
    if (!s) throw new AppError("not_found", "Scan not found");
    return { status: s.status, total: s.total_jobs, done: s.done_jobs, failed: s.failed_jobs, costUsd: Number(s.cost_usd) };
  });
}

/* ─────────────────────────────── Settings ─────────────────────────────── */

const SettingsInput = z.object({
  brandName: z.string().trim().min(1, "Enter the brand name").max(80, "Keep the brand name under 80 characters"),
  brandAliases: z.array(z.string().trim().min(2, "Each other name needs at least 2 characters").max(80, "Keep each other name under 80 characters")).max(10, "Add up to 10 other names"),
  category: z.string().trim().max(120, "Keep the category under 120 characters").nullable(),
  country: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, "Enter a country name or two-letter code, like India or IN")
    .nullable(),
  engines: z.array(z.enum(ENGINE_IDS as unknown as [EngineId, ...EngineId[]])).min(1, "Choose at least one engine"),
  runsPerPrompt: z.coerce.number().int().min(1, "Choose 1 to 5 answers per prompt").max(5, "Choose 1 to 5 answers per prompt"),
  schedule: z.enum(["off", "daily", "weekly"]),
  mode: z.enum(["live", "simulated"]),
  claudeModel: z.enum(CLAUDE_MODELS),
  scoring: z.enum(["auto", "rules"])
});
export type GeoSettingsInput = z.input<typeof SettingsInput>;

export async function saveGeoSettings(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string, input: GeoSettingsInput): Promise<void> {
  const v = parse(SettingsInput, {
    ...input,
    brandAliases: splitList(input.brandAliases as string[]),
    category: input.category || null,
    country: input.country ? countryCode(input.country) : null
  });
  await run(db, actor, access, "websites.manage", async (tx) => {
    await visibleWebsite(tx, websiteId);
    await tx.exec(
      `insert into geo_settings (website_id, organization_id, brand_name, brand_aliases, category, country, engines, runs_per_prompt, schedule, mode, claude_model, scoring)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       on conflict (website_id) do update set brand_name = excluded.brand_name, brand_aliases = excluded.brand_aliases, category = excluded.category,
         country = excluded.country, engines = excluded.engines, runs_per_prompt = excluded.runs_per_prompt, schedule = excluded.schedule,
         mode = excluded.mode, claude_model = excluded.claude_model, scoring = excluded.scoring, updated_at = now()`,
      [websiteId, tx.orgId, v.brandName, v.brandAliases, v.category, v.country, v.engines, v.runsPerPrompt, v.schedule, v.mode, v.claudeModel, v.scoring]
    );
    if (v.schedule === "off") {
      await tx.exec(`update schedules set enabled = false, updated_at = now() where website_id = $1 and job_type = $2`, [websiteId, GEO_SCHEDULE_JOB]);
    } else {
      const minutes = SCHEDULE_MINUTES[v.schedule];
      await tx.exec(
        `insert into schedules (id, organization_id, website_id, job_type, payload, interval_minutes, next_run_at)
         values (gen_random_uuid(), $1, $2, $3, $4, $5, now() + make_interval(mins => $5))
         on conflict (website_id, job_type) do update set
           interval_minutes = excluded.interval_minutes,
           next_run_at = case when schedules.enabled and schedules.interval_minutes = excluded.interval_minutes then schedules.next_run_at else excluded.next_run_at end,
           enabled = true, updated_at = now()`,
        [tx.orgId, websiteId, GEO_SCHEDULE_JOB, JSON.stringify({ websiteId }), minutes]
      );
    }
    await audit(tx, tx.orgId, "user", actor.userId, "geo.settings_saved", "website", websiteId, {
      engines: v.engines,
      runs_per_prompt: v.runsPerPrompt,
      schedule: v.schedule,
      mode: v.mode,
      claude_model: v.claudeModel,
      scoring: v.scoring
    });
  });
}

export async function nextScheduledScan(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string): Promise<Date | null> {
  return run(db, actor, access, "workspace.view", async (tx) => {
    const row = await tx.maybe<{ next_run_at: Date }>(`select next_run_at from schedules where website_id = $1 and job_type = $2 and enabled`, [websiteId, GEO_SCHEDULE_JOB]);
    return row?.next_run_at ?? null;
  });
}

export async function setMonthlyBudget(db: Db, actor: Actor, access: WorkspaceAccess, usd: number): Promise<void> {
  const v = parse(z.coerce.number().min(0, "The cap can't be negative").max(10_000, "Keep the cap at $10,000 or less"), usd);
  await run(db, actor, access, "integrations.manage", async (tx) => {
    await tx.exec(
      `insert into geo_workspace_settings (organization_id, monthly_budget_usd) values ($1, $2)
       on conflict (organization_id) do update set monthly_budget_usd = excluded.monthly_budget_usd, updated_at = now()`,
      [tx.orgId, v]
    );
    await audit(tx, tx.orgId, "user", actor.userId, "geo.budget_set", "organization", tx.orgId, { monthly_budget_usd: v });
  });
}

export async function geoBudget(db: Db, actor: Actor, access: WorkspaceAccess): Promise<Budget> {
  return run(db, actor, access, "workspace.view", (tx) => budgetState(tx));
}

/* ─────────────────────────────── Prompts ─────────────────────────────── */

export async function listPrompts(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string): Promise<PromptInfo[]> {
  return run(db, actor, access, "workspace.view", async (tx) => {
    await visibleWebsite(tx, websiteId);
    return tx.q<PromptInfo>(`select id, text, stage, active from geo_prompts where website_id = $1 order by active desc, created_at, id`, [websiteId]);
  });
}

/** Adds one prompt per line; lines already tracked are switched back on. Returns how many were added. */
export async function addPrompts(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string, text: string, stage: string | null): Promise<number> {
  const lines = [...new Set(String(text ?? "").split(/\r?\n/).map((l) => l.trim().replace(/\s+/g, " ")).filter(Boolean))];
  if (!lines.length) throw new AppError("invalid_input", "Enter at least one prompt");
  if (lines.some((l) => l.length > 300)) throw new AppError("invalid_input", "Keep each prompt under 300 characters");
  const st = stage && (PROMPT_STAGES as readonly string[]).includes(stage) ? stage : null;
  return run(db, actor, access, "work.run", async (tx) => {
    await visibleWebsite(tx, websiteId);
    const active = await tx.one<{ n: number }>(`select count(*) as n from geo_prompts where website_id = $1 and active`, [websiteId]);
    let added = 0;
    for (const line of lines) {
      const existing = await tx.maybe<{ id: string; active: boolean }>(`select id, active from geo_prompts where website_id = $1 and lower(text) = lower($2)`, [websiteId, line]);
      if (existing?.active) continue;
      if (active.n + added >= MAX_PROMPTS) throw new AppError("limit_reached", `Track up to ${MAX_PROMPTS} prompts per website. Switch some off first.`);
      if (existing) await tx.exec(`update geo_prompts set active = true, stage = coalesce($2, stage) where id = $1`, [existing.id, st]);
      else await tx.exec(`insert into geo_prompts (organization_id, website_id, text, stage) values ($1, $2, $3, $4)`, [tx.orgId, websiteId, line, st]);
      added++;
    }
    if (added) await audit(tx, tx.orgId, "user", actor.userId, "geo.prompts_added", "website", websiteId, { count: added });
    return added;
  });
}

export async function setPromptActive(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string, promptId: string, active: boolean): Promise<void> {
  assertId(promptId, "Prompt");
  await run(db, actor, access, "work.run", async (tx) => {
    await visibleWebsite(tx, websiteId);
    if (active) {
      const n = await tx.one<{ n: number }>(`select count(*) as n from geo_prompts where website_id = $1 and active`, [websiteId]);
      if (n.n >= MAX_PROMPTS) throw new AppError("limit_reached", `Track up to ${MAX_PROMPTS} prompts per website.`);
    }
    const changed = await tx.exec(`update geo_prompts set active = $3 where id = $1 and website_id = $2`, [promptId, websiteId, active]);
    if (!changed) throw new AppError("not_found", "Prompt not found");
  });
}

/* ─────────────────────────────── Competitors ─────────────────────────────── */

export interface CompetitorRow {
  id: string;
  name: string;
  aliases: string[];
  domain: string | null;
  active: boolean;
}

export async function listCompetitors(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string): Promise<CompetitorRow[]> {
  return run(db, actor, access, "workspace.view", async (tx) => {
    await visibleWebsite(tx, websiteId);
    return tx.q<CompetitorRow>(`select id, name, aliases, domain, active from geo_competitors where website_id = $1 order by active desc, created_at, id`, [websiteId]);
  });
}

const CompetitorInput = z.object({
  name: z.string().trim().min(1, "Enter the competitor's name").max(80, "Keep the name under 80 characters"),
  aliases: z.array(z.string().trim().min(2, "Each other name needs at least 2 characters").max(80, "Keep each other name under 80 characters")).max(10, "Add up to 10 other names"),
  domain: z.string().max(253, "That website address is too long").nullable()
});

export async function addCompetitor(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string, input: { name: string; aliases: string; domain: string }): Promise<void> {
  const domain = cleanDomain(input.domain);
  if (input.domain?.trim() && !domain.includes(".")) throw new AppError("invalid_input", "Enter a website like example.com");
  const v = parse(CompetitorInput, { name: input.name, aliases: splitList(input.aliases), domain: domain || null });
  await run(db, actor, access, "work.run", async (tx) => {
    await visibleWebsite(tx, websiteId);
    const existing = await tx.maybe<{ id: string; active: boolean }>(`select id, active from geo_competitors where website_id = $1 and lower(name) = lower($2)`, [websiteId, v.name]);
    if (existing?.active) throw new AppError("conflict", `${v.name} is already tracked`);
    const n = await tx.one<{ n: number }>(`select count(*) as n from geo_competitors where website_id = $1 and active`, [websiteId]);
    if (n.n >= MAX_COMPETITORS) throw new AppError("limit_reached", `Track up to ${MAX_COMPETITORS} competitors per website.`);
    if (existing) {
      await tx.exec(`update geo_competitors set active = true, aliases = $2, domain = $3 where id = $1`, [existing.id, v.aliases, v.domain]);
    } else {
      await tx.exec(`insert into geo_competitors (organization_id, website_id, name, aliases, domain) values ($1, $2, $3, $4, $5)`, [tx.orgId, websiteId, v.name, v.aliases, v.domain]);
    }
    await audit(tx, tx.orgId, "user", actor.userId, "geo.competitor_added", "website", websiteId, { name: v.name });
  });
}

export async function setCompetitorActive(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string, competitorId: string, active: boolean): Promise<void> {
  assertId(competitorId, "Competitor");
  await run(db, actor, access, "work.run", async (tx) => {
    await visibleWebsite(tx, websiteId);
    if (active) {
      const n = await tx.one<{ n: number }>(`select count(*) as n from geo_competitors where website_id = $1 and active`, [websiteId]);
      if (n.n >= MAX_COMPETITORS) throw new AppError("limit_reached", `Track up to ${MAX_COMPETITORS} competitors per website.`);
    }
    const changed = await tx.exec(`update geo_competitors set active = $3 where id = $1 and website_id = $2`, [competitorId, websiteId, active]);
    if (!changed) throw new AppError("not_found", "Competitor not found");
  });
}

/* ─────────────────────────────── Scans ─────────────────────────────── */

export async function startScan(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string): Promise<{ scanId: string; estimate: ScanEstimate }> {
  return run(db, actor, access, "work.run", async (tx) => {
    await visibleWebsite(tx, websiteId);
    return createScan(tx, { websiteId, trigger: "manual", userId: actor.userId });
  });
}

export async function cancelScan(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string, scanId: string): Promise<void> {
  assertId(scanId, "Scan");
  await run(db, actor, access, "work.run", async (tx) => {
    await visibleWebsite(tx, websiteId);
    const n = await tx.exec(
      `update geo_scans set status = case when done_jobs > 0 then 'done' else 'cancelled' end, error = 'Stopped by a team member', finished_at = now()
       where id = $1 and website_id = $2 and status = 'running'`,
      [scanId, websiteId]
    );
    if (!n) throw new AppError("conflict", "That scan has already finished");
    const skipped = await tx.exec(`update geo_responses set status = 'error', error = 'Skipped: scan stopped', answered_at = now() where scan_id = $1 and status = 'pending'`, [scanId]);
    if (skipped) await tx.exec(`update geo_scans set failed_jobs = failed_jobs + $2 where id = $1`, [scanId, skipped]);
    await audit(tx, tx.orgId, "user", actor.userId, "geo.scan_cancelled", "geo_scan", scanId, {});
  });
}

/* ─────────────────────────────── Alerts ─────────────────────────────── */

export interface AlertRow {
  id: string;
  scan_id: string;
  type: AlertType;
  severity: AlertSeverity;
  title: string;
  detail: string;
  link: string | null;
  simulated: boolean;
  scan_date: Date;
  read_at: Date | null;
  created_at: Date;
}

export const ALERTS_PAGE_SIZE = 30;

export interface AlertFilters {
  type?: string | null;
  unread?: boolean;
  page?: number;
}

export async function listAlerts(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string, f: AlertFilters = {}) {
  return run(db, actor, access, "workspace.view", async (tx) => {
    await visibleWebsite(tx, websiteId);
    const type = isAlertType(f.type) ? f.type : null;
    const where = `website_id = $1 and ($2::text is null or type = $2) and (not $3::boolean or read_at is null)`;
    const params = [websiteId, type, !!f.unread];
    const counts = await tx.one<{ total: number; unread: number }>(
      `select (select count(*) from geo_alerts where ${where}) as total,
              (select count(*) from geo_alerts where website_id = $1 and read_at is null) as unread`,
      params
    );
    const pages = Math.max(1, Math.ceil(counts.total / ALERTS_PAGE_SIZE));
    const page = Math.min(Math.max(1, Math.floor(f.page ?? 1)), pages);
    const rows = await tx.q<AlertRow>(
      `select id, scan_id, type, severity, title, detail, link, simulated, scan_date, read_at, created_at from geo_alerts
       where ${where}
       order by scan_date desc, case severity when 'critical' then 0 when 'warning' then 1 else 2 end, created_at, id
       limit ${ALERTS_PAGE_SIZE} offset ${(page - 1) * ALERTS_PAGE_SIZE}`,
      params
    );
    const lastCheck = await tx.maybe<{ id: string; created_at: Date; alerts_checked_at: Date | null }>(
      `select id, created_at, alerts_checked_at from geo_scans where website_id = $1 and status in ('done', 'failed') order by created_at desc limit 1`,
      [websiteId]
    );
    return { rows, total: counts.total, unread: counts.unread, page, pages, rules: await loadAlertRules(tx, websiteId), latestScan: lastCheck };
  });
}

export async function unreadAlertCount(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string): Promise<number> {
  return run(db, actor, access, "workspace.view", async (tx) => {
    const r = await tx.one<{ n: number }>(`select count(*) as n from geo_alerts where website_id = $1 and read_at is null`, [websiteId]);
    return r.n;
  });
}

/** Marks the given alerts (or every alert, when ids is null) read or unread. */
export async function markAlertsRead(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string, ids: string[] | null, read: boolean): Promise<number> {
  return run(db, actor, access, "work.run", async (tx) => {
    await visibleWebsite(tx, websiteId);
    for (const id of ids ?? []) assertId(id, "Alert");
    const r = await tx.q(
      `update geo_alerts set read_at = case when $3::boolean then coalesce(read_at, now()) end
       where website_id = $1 and ($2::uuid[] is null or id = any($2::uuid[])) and (read_at is null) = $3::boolean
       returning id`,
      [websiteId, ids, read]
    );
    return r.length;
  });
}

const RuleInput = z.object({
  type: z.enum(ALERT_TYPES),
  enabled: z.boolean(),
  threshold: z.number().finite().nullable()
});

/** Saves every rule's on/off state and threshold (thresholds outside each rule's range are refused). */
export async function saveAlertRules(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string, rules: AlertRule[]): Promise<void> {
  const list = parse(z.array(RuleInput).max(ALERT_TYPES.length), rules);
  for (const r of list) {
    const info = ALERT_RULES[r.type];
    if (info.threshold === null) r.threshold = null;
    else if (r.threshold === null || r.threshold < info.min || r.threshold > info.max)
      throw new AppError("invalid_input", `${info.label}: enter ${info.min} to ${info.max} ${info.unit}`);
  }
  await run(db, actor, access, "websites.manage", async (tx) => {
    await visibleWebsite(tx, websiteId);
    for (const r of list) {
      await tx.exec(
        `insert into geo_alert_rules (website_id, organization_id, type, enabled, threshold) values ($1, $2, $3, $4, $5)
         on conflict (website_id, type) do update set enabled = excluded.enabled, threshold = excluded.threshold, updated_at = now()`,
        [websiteId, tx.orgId, r.type, r.enabled, r.threshold]
      );
    }
    await audit(tx, tx.orgId, "user", actor.userId, "geo.alert_rules_saved", "website", websiteId, {
      rules: list.map((r) => `${r.type}:${r.enabled ? (r.threshold ?? "on") : "off"}`)
    });
  });
}

/** Checks the latest finished scan again (after changing rules, say). Returns the number of new alerts. */
export async function recheckAlerts(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string): Promise<number> {
  return run(db, actor, access, "work.run", async (tx) => {
    await visibleWebsite(tx, websiteId);
    const latest = await tx.maybe<{ id: string }>(
      `select id from geo_scans where website_id = $1 and status in ('done', 'failed') order by created_at desc limit 1`,
      [websiteId]
    );
    if (!latest) throw new AppError("conflict", "There's no finished scan to check yet.");
    return checkWithHistory(tx, latest.id);
  });
}

