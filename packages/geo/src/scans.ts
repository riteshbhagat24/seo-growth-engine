// Running a scan: every active prompt × chosen engine × run becomes one answer
// slot (a geo_responses row). The geo.scan job fills the slots in parallel,
// as many as fit before the job's deadline, then asks to be continued. No
// database transaction is held open while an engine is being asked.
import { workspaceApiKey, recordIntegrationError, type KeyProvider } from "@sge/core";
import type { Db } from "@sge/db";
import { enqueue, type JobHandler } from "@sge/jobs";
import { ownerOf, scoreAnswer } from "./analyze";
import type { CitationRow, MentionRow, ResponseRow, ScanData } from "./metrics";
import { ENGINES, EngineError, isEngineId, modelFor, simulate, typicalAnswerCost, type EngineId, type EngineResult } from "./engines";
import { estimateCost, TYPICAL_SCORING } from "./pricing";
import { audit, SqlTx, tenant } from "./sql";
import { brandKey, competitorKey, type Entity } from "./types";
import { cleanDomain } from "./util";

export const GEO_SCAN_JOB = "geo.scan";
export const GEO_SCHEDULE_JOB = "geo.schedule";
/** Checks a finished scan against the website's alert rules. */
export const GEO_ALERTS_JOB = "geo.alerts";
export const SCHEDULE_MINUTES = { daily: 1440, weekly: 10080 } as const;

/** Tries per answer before it is recorded as failed (timeouts and rate limits only). */
export const MAX_ATTEMPTS = 3;
/** Answers asked of one engine at the same time. */
const PER_ENGINE_CONCURRENCY = 3;
/** Most cited pages stored per answer. */
const MAX_CITATIONS = 40;
/**
 * A call starts only if at least this much time is left before the job's deadline,
 * so a slow answer is not cut off (and paid for) half way.
 */
const START_MS: Record<EngineId, number> = { chatgpt: 26_000, claude: 30_000, gemini: 16_000, perplexity: 14_000 };
const SCORING_MS = 7_000;

export interface GeoSettings {
  website_id: string;
  brand_name: string;
  brand_aliases: string[];
  category: string | null;
  country: string | null;
  engines: string[];
  runs_per_prompt: number;
  schedule: "off" | "daily" | "weekly";
  mode: "live" | "simulated";
  claude_model: string;
  scoring: "auto" | "rules";
}

/* ───────────────────────────── Spending cap ───────────────────────────── */

export interface Budget {
  budgetUsd: number;
  spentUsd: number;
  remainingUsd: number;
}

export async function budgetState(tx: SqlTx): Promise<Budget> {
  const row = await tx.maybe<{ budget: number; spent: number }>(
    `select monthly_budget_usd as budget,
            case when spent_month = date_trunc('month', now() at time zone 'utc')::date then spent_usd else 0 end as spent
     from geo_workspace_settings where organization_id = $1`,
    [tx.orgId]
  );
  const budgetUsd = row?.budget ?? 50;
  const spentUsd = row?.spent ?? 0;
  return { budgetUsd, spentUsd, remainingUsd: Math.max(0, budgetUsd - spentUsd) };
}

export async function addSpend(tx: SqlTx, usd: number): Promise<void> {
  if (!(usd > 0)) return;
  await tx.exec(
    `insert into geo_workspace_settings (organization_id, spent_month, spent_usd)
     values ($1, date_trunc('month', now() at time zone 'utc')::date, $2)
     on conflict (organization_id) do update set
       spent_usd = case when geo_workspace_settings.spent_month = excluded.spent_month
                        then geo_workspace_settings.spent_usd + excluded.spent_usd else excluded.spent_usd end,
       spent_month = excluded.spent_month,
       updated_at = now()`,
    [tx.orgId, usd]
  );
}

/* ─────────────────────────────── Setup ─────────────────────────────── */

export async function loadSettings(tx: SqlTx, websiteId: string): Promise<GeoSettings | null> {
  return tx.maybe<GeoSettings>(`select * from geo_settings where website_id = $1`, [websiteId]);
}

/** The brand first, then active competitors (oldest first). */
/** One scan's answered rows: what every report and alert is computed from. */
export async function loadScanData(tx: SqlTx, scanId: string): Promise<ScanData> {
  const responses = await tx.q<ResponseRow>(
    `select id, engine, prompt_id, search_queries, other_brands from geo_responses where scan_id = $1 and status = 'ok'`,
    [scanId]
  );
  const mentions = await tx.q<MentionRow>(
    `select m.response_id, m.entity_key, m.mentioned, m.rank, m.sentiment, m.evidence
     from geo_mentions m join geo_responses r on r.id = m.response_id where r.scan_id = $1 and r.status = 'ok'`,
    [scanId]
  );
  const citations = await tx.q<CitationRow>(
    `select c.response_id, c.url, c.domain, c.title, c.kind, c.owner_key
     from geo_citations c join geo_responses r on r.id = c.response_id where r.scan_id = $1 and r.status = 'ok'`,
    [scanId]
  );
  return { responses, mentions, citations };
}

export async function loadEntities(tx: SqlTx, websiteId: string, settings?: GeoSettings | null): Promise<Entity[]> {
  const s = settings ?? (await loadSettings(tx, websiteId));
  if (!s) return [];
  const site = await tx.maybe<{ domain: string }>(`select domain from websites where id = $1`, [websiteId]);
  const competitors = await tx.q<{ id: string; name: string; aliases: string[]; domain: string | null }>(
    `select id, name, aliases, domain from geo_competitors where website_id = $1 and active order by created_at, id`,
    [websiteId]
  );
  return [
    { key: brandKey, type: "brand", id: null, name: s.brand_name, aliases: s.brand_aliases ?? [], domain: cleanDomain(site?.domain) || null },
    ...competitors.map((c) => ({ key: competitorKey(c.id), type: "competitor" as const, id: c.id, name: c.name, aliases: c.aliases ?? [], domain: cleanDomain(c.domain) || null }))
  ];
}

/** Engine providers with a working key in this workspace. */
export async function connectedProviders(tx: SqlTx): Promise<Set<string>> {
  const rows = await tx.q<{ provider: string }>(
    `select provider from integrations where organization_id = $1 and status = 'active' and credentials_enc is not null`,
    [tx.orgId]
  );
  return new Set(rows.map((r) => r.provider));
}

/** Engines a scan of this website would ask: chosen in settings and (in live mode) with a key. */
export function scanEngines(settings: GeoSettings, connected: Set<string>): EngineId[] {
  const chosen = settings.engines.filter(isEngineId);
  return settings.mode === "simulated" ? chosen : chosen.filter((e) => connected.has(ENGINES[e].keyProvider));
}

export interface ScanEstimate {
  answers: number;
  costUsd: number;
  byEngine: { engine: EngineId; answers: number; costUsd: number }[];
}

export function estimateScan(settings: GeoSettings, prompts: number, engines: EngineId[], claudeScoring: boolean): ScanEstimate {
  if (settings.mode === "simulated") return { answers: prompts * engines.length * settings.runs_per_prompt, costUsd: 0, byEngine: engines.map((engine) => ({ engine, answers: prompts * settings.runs_per_prompt, costUsd: 0 })) };
  const scoring = claudeScoring ? estimateCost("claude-haiku-5-5", TYPICAL_SCORING) : 0;
  const byEngine = engines.map((engine) => {
    const answers = prompts * settings.runs_per_prompt;
    return { engine, answers, costUsd: answers * (typicalAnswerCost(engine, settings.claude_model) + scoring) };
  });
  return { answers: byEngine.reduce((s, e) => s + e.answers, 0), costUsd: byEngine.reduce((s, e) => s + e.costUsd, 0), byEngine };
}

export class ScanRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScanRefused";
  }
}

/** Closes a "running" scan whose job is gone (failed for good), so a new scan can start. */
async function closeStaleScans(tx: SqlTx, websiteId: string): Promise<void> {
  await tx.exec(
    `update geo_scans s set status = 'failed', error = coalesce(s.error, 'Stopped: the background job ended unexpectedly'), finished_at = now()
     where s.website_id = $1 and s.status = 'running'
       and not exists (select 1 from jobs j where j.organization_id = s.organization_id and j.type = $2
                         and j.payload->>'scanId' = s.id::text and j.status in ('queued', 'running'))`,
    [websiteId, GEO_SCAN_JOB]
  );
}

/**
 * Creates a scan (and its answer slots) and queues the job that runs it.
 * Throws ScanRefused with a user-safe reason when it can't start.
 */
export async function createScan(
  tx: SqlTx,
  o: { websiteId: string; trigger: "manual" | "schedule"; userId: string | null }
): Promise<{ scanId: string; estimate: ScanEstimate }> {
  const settings = await loadSettings(tx, o.websiteId);
  if (!settings) throw new ScanRefused("Set up the brand for this website first (AI visibility → Settings).");
  const prompts = await tx.one<{ n: number }>(`select count(*) as n from geo_prompts where website_id = $1 and active`, [o.websiteId]);
  if (!prompts.n) throw new ScanRefused("Add at least one prompt to track first.");
  const connected = await connectedProviders(tx);
  const engines = scanEngines(settings, connected);
  if (!engines.length) {
    throw new ScanRefused(
      settings.mode === "simulated"
        ? "Choose at least one engine in Settings."
        : "None of the chosen engines has an API key yet. Add one under Settings → Integrations, or switch this website to simulated mode."
    );
  }
  const claudeScoring = settings.scoring === "auto" && connected.has("anthropic");
  const estimate = estimateScan(settings, prompts.n, engines, claudeScoring);
  if (settings.mode === "live") {
    const budget = await budgetState(tx);
    if (budget.remainingUsd <= 0) throw new ScanRefused(`This month's AI spending cap ($${budget.budgetUsd.toFixed(2)}) has been reached.`);
    if (estimate.costUsd > budget.remainingUsd) {
      throw new ScanRefused(
        `This scan would cost about $${estimate.costUsd.toFixed(2)}, but only $${budget.remainingUsd.toFixed(2)} of this month's $${budget.budgetUsd.toFixed(2)} cap is left. ` +
          "Ask fewer engines or runs, or raise the cap."
      );
    }
  }
  await closeStaleScans(tx, o.websiteId);
  const running = await tx.maybe(`select id from geo_scans where website_id = $1 and status = 'running'`, [o.websiteId]);
  if (running) throw new ScanRefused("A scan is already running for this website.");

  const scan = await tx.one<{ id: string }>(
    `insert into geo_scans (organization_id, website_id, trigger, engines, runs_per_prompt, total_jobs, simulated, created_by_user_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
    [tx.orgId, o.websiteId, o.trigger, engines, settings.runs_per_prompt, estimate.answers, settings.mode === "simulated", o.userId]
  );
  await tx.exec(
    `insert into geo_responses (organization_id, website_id, scan_id, prompt_id, engine, run_index, simulated)
     select $1, $2, $3, p.id, e.engine, r.i, $6
     from geo_prompts p
     cross join unnest($4::text[]) with ordinality as e(engine, ord)
     cross join generate_series(1, $5::int) as r(i)
     where p.website_id = $2 and p.active`,
    [tx.orgId, o.websiteId, scan.id, engines, settings.runs_per_prompt, settings.mode === "simulated"]
  );
  await enqueue(tx.tx, {
    type: GEO_SCAN_JOB,
    organizationId: tx.orgId,
    websiteId: o.websiteId,
    payload: { scanId: scan.id },
    idempotencyKey: `${GEO_SCAN_JOB}:${scan.id}`,
    maxAttempts: 3,
    createdByUserId: o.userId
  });
  await audit(tx, tx.orgId, o.userId ? "user" : "system", o.userId, "geo.scan_started", "geo_scan", scan.id, {
    website_id: o.websiteId,
    trigger: o.trigger,
    engines,
    answers: estimate.answers,
    estimated_cost_usd: Number(estimate.costUsd.toFixed(4)),
    simulated: settings.mode === "simulated"
  });
  return { scanId: scan.id, estimate };
}

/** Marks a finished scan done (or failed when no answer came back). */
async function finishScan(tx: SqlTx, scanId: string, note?: string): Promise<void> {
  const finished = await tx.maybe<{ website_id: string }>(
    `update geo_scans set
       status = case when done_jobs > 0 then 'done' else 'failed' end,
       error = coalesce($2, error, case when done_jobs = 0 then 'No engine returned an answer' end),
       finished_at = now()
     where id = $1 and status = 'running'
     returning website_id`,
    [scanId, note ?? null]
  );
  if (!finished) return;
  // Alerts run as their own job, so a problem there never fails the scan.
  await enqueue(tx.tx, {
    type: GEO_ALERTS_JOB,
    organizationId: tx.orgId,
    websiteId: finished.website_id,
    payload: { scanId },
    idempotencyKey: `${GEO_ALERTS_JOB}:${scanId}`,
    maxAttempts: 3
  });
}

/* ───────────────────────────── The job ───────────────────────────── */

interface Slot {
  id: string;
  prompt_id: string;
  engine: EngineId;
  run_index: number;
  attempts: number;
}

interface Context {
  orgId: string;
  scanId: string;
  scanIndex: number;
  simulated: boolean;
  settings: GeoSettings;
  entities: Entity[];
  prompts: Map<string, string>;
  keys: Partial<Record<EngineId, string>>;
  scoringKey: string | null;
}

async function loadContext(db: Db, orgId: string, scanId: string): Promise<Context | "finished" | null> {
  return tenant(db, orgId, async (tx) => {
    const scan = await tx.maybe<{ id: string; website_id: string; status: string; engines: string[]; simulated: boolean }>(
      `select id, website_id, status, engines, simulated from geo_scans where id = $1`,
      [scanId]
    );
    if (!scan) return null;
    if (scan.status !== "running") return "finished";
    const settings = await loadSettings(tx, scan.website_id);
    if (!settings) return null;
    const entities = await loadEntities(tx, scan.website_id, settings);
    const prompts = await tx.q<{ id: string; text: string }>(
      `select distinct p.id, p.text from geo_prompts p join geo_responses r on r.prompt_id = p.id where r.scan_id = $1`,
      [scanId]
    );
    const index = await tx.one<{ n: number }>(
      `select count(*) as n from geo_scans where website_id = $1 and created_at < (select created_at from geo_scans where id = $2)`,
      [scan.website_id, scanId]
    );
    const keys: Partial<Record<EngineId, string>> = {};
    let scoringKey: string | null = null;
    if (!scan.simulated) {
      for (const e of scan.engines.filter(isEngineId)) {
        const key = await workspaceApiKey(tx.tx, orgId, ENGINES[e].keyProvider);
        if (key) keys[e] = key;
      }
      if (settings.scoring === "auto") scoringKey = keys.claude ?? (await workspaceApiKey(tx.tx, orgId, "anthropic"));
    }
    return {
      orgId,
      scanId,
      scanIndex: index.n,
      simulated: scan.simulated,
      settings,
      entities,
      prompts: new Map(prompts.map((p) => [p.id, p.text])),
      keys,
      scoringKey
    };
  });
}

async function askEngine(c: Context, slot: Slot, signal: AbortSignal): Promise<EngineResult> {
  const prompt = c.prompts.get(slot.prompt_id) ?? "";
  if (c.simulated) {
    return simulate({
      engine: slot.engine,
      prompt,
      category: c.settings.category,
      entities: c.entities,
      scanIndex: c.scanIndex,
      seed: `${c.scanId}|${slot.prompt_id}|${slot.engine}|${slot.run_index}`
    });
  }
  const apiKey = c.keys[slot.engine];
  if (!apiKey) throw new EngineError(`No ${ENGINES[slot.engine].provider} API key. Add it under Settings → Integrations.`, 401, false);
  return ENGINES[slot.engine].run({ prompt, country: c.settings.country, apiKey, model: modelFor(slot.engine, c.settings.claude_model), signal });
}

/** Asks one engine one prompt, scores the answer and stores it. Never throws. */
async function fillSlot(db: Db, c: Context, slot: Slot, signal: AbortSignal): Promise<{ costUsd: number }> {
  const started = Date.now();
  try {
    const result = await askEngine(c, slot, signal);
    if (!result.answer.trim()) throw new EngineError("The engine returned an empty answer", 0, true);
    const scored = await scoreAnswer({ answer: result.answer, entities: c.entities, category: c.settings.category, anthropicKey: c.scoringKey, signal });
    const engineCost = c.simulated
      ? 0
      : (result.costUsd ??
        estimateCost(result.model || modelFor(slot.engine, c.settings.claude_model), {
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          searches: result.searches ?? 0,
          requests: result.requests ?? 1
        }));
    const costUsd = engineCost + scored.costUsd;
    await tenant(db, c.orgId, async (tx) => {
      await lockScan(tx, c.scanId);
      const saved = await tx.exec(
        `update geo_responses set status = 'ok', attempts = attempts + 1, model = $2, answer = $3, search_queries = $4, other_brands = $5,
           analyzer = $6, latency_ms = $7, input_tokens = $8, output_tokens = $9, cost_usd = $10, error = $11, answered_at = now()
         where id = $1 and status = 'pending'`,
        [
          slot.id,
          result.model,
          result.answer.slice(0, 30_000),
          JSON.stringify(result.searchQueries.slice(0, 20)),
          JSON.stringify(scored.otherBrands),
          scored.analyzer,
          Date.now() - started,
          result.inputTokens,
          result.outputTokens,
          costUsd,
          scored.note ? `Scored with rules: ${scored.note}` : null
        ]
      );
      if (!saved) return;
      const mentions = c.entities.map((e) => ({ e, s: scored.scores.get(e.key)! }));
      await tx.exec(
        `insert into geo_mentions (response_id, entity_key, organization_id, website_id, mentioned, rank, sentiment, evidence)
         select $1, m.key, $2, $3, m.mentioned, m.rank, m.sentiment, m.evidence
         from jsonb_to_recordset($4::jsonb) as m(key text, mentioned boolean, rank int, sentiment text, evidence text)`,
        [slot.id, c.orgId, c.settings.website_id, JSON.stringify(mentions.map(({ e, s }) => ({ key: e.key, mentioned: s.mentioned, rank: s.rank, sentiment: s.sentiment, evidence: s.evidence })))]
      );
      const citations = result.citations.slice(0, MAX_CITATIONS).map((ci) => {
        const { domain, ownerKey } = ownerOf(ci, c.entities);
        return { url: ci.url.slice(0, 2000), domain: domain || "unknown", title: (ci.title ?? "").slice(0, 300), kind: ci.kind, owner_key: ownerKey };
      });
      if (citations.length) {
        await tx.exec(
          `insert into geo_citations (response_id, organization_id, website_id, url, domain, title, kind, owner_key)
           select $1, $2, $3, c.url, c.domain, nullif(c.title, ''), c.kind, c.owner_key
           from jsonb_to_recordset($4::jsonb) as c(url text, domain text, title text, kind text, owner_key text)`,
          [slot.id, c.orgId, c.settings.website_id, JSON.stringify(citations)]
        );
      }
      await tx.exec(`update geo_scans set done_jobs = done_jobs + 1, cost_usd = cost_usd + $2 where id = $1`, [c.scanId, costUsd]);
      await addSpend(tx, costUsd);
    });
    return { costUsd };
  } catch (err) {
    const e = err instanceof EngineError ? err : new EngineError((err as Error)?.message ?? String(err), 0, signal.aborted);
    const final = !e.retryable || slot.attempts + 1 >= MAX_ATTEMPTS;
    await tenant(db, c.orgId, async (tx) => {
      await lockScan(tx, c.scanId);
      if (final) {
        const n = await tx.exec(
          `update geo_responses set status = 'error', attempts = attempts + 1, error = $2, latency_ms = $3, answered_at = now() where id = $1 and status = 'pending'`,
          [slot.id, e.message.slice(0, 500), Date.now() - started]
        );
        if (n) await tx.exec(`update geo_scans set failed_jobs = failed_jobs + 1 where id = $1`, [c.scanId]);
      } else {
        await tx.exec(`update geo_responses set attempts = attempts + 1, error = $2 where id = $1 and status = 'pending'`, [slot.id, e.message.slice(0, 500)]);
      }
      // A rejected key fails every answer from that engine: stop asking it in this scan.
      if (e.status === 401 || e.status === 403) {
        const n = await tx.exec(
          `update geo_responses set status = 'error', error = $3, answered_at = now() where scan_id = $1 and engine = $2 and status = 'pending'`,
          [c.scanId, slot.engine, e.message.slice(0, 500)]
        );
        if (n) await tx.exec(`update geo_scans set failed_jobs = failed_jobs + $2 where id = $1`, [c.scanId, n]);
        if (!c.simulated) await recordIntegrationError(tx.tx, c.orgId, ENGINES[slot.engine].keyProvider as KeyProvider, e.message);
        delete c.keys[slot.engine];
      }
    });
    return { costUsd: 0 };
  }
}

/**
 * Every write for a scan locks its row first, so parallel answers for the same
 * scan take their locks in the same order and never deadlock.
 */
async function lockScan(tx: SqlTx, scanId: string): Promise<void> {
  await tx.q(`select id from geo_scans where id = $1 for update`, [scanId]);
}

/** Skips every answer still waiting (spending cap reached, or the scan was cancelled). */
async function skipPending(tx: SqlTx, scanId: string, reason: string): Promise<void> {
  const n = await tx.exec(`update geo_responses set status = 'error', error = $2, answered_at = now() where scan_id = $1 and status = 'pending'`, [scanId, reason]);
  if (n) await tx.exec(`update geo_scans set failed_jobs = failed_jobs + $2 where id = $1`, [scanId, n]);
}

export function geoScanHandler(): JobHandler {
  return async ({ job, appDb, deadline }) => {
    const scanId = String((job.payload as { scanId?: unknown })?.scanId ?? "");
    const orgId = job.organizationId;
    if (!orgId) return { done: true };
    const c = await loadContext(appDb, orgId, scanId);
    if (c === "finished") return { done: true };
    if (!c || c.prompts.size === 0) {
      await tenant(appDb, orgId, (tx) => finishScan(tx, scanId, c ? undefined : "Settings for this website were removed"));
      return { done: true };
    }

    const pending = await tenant(appDb, c.orgId, (tx) =>
      tx.q<Slot>(
        `select id, prompt_id, engine, run_index, attempts from geo_responses
         where scan_id = $1 and status = 'pending' order by attempts, run_index, created_at, id limit 400`,
        [scanId]
      )
    );
    if (!pending.length) {
      await tenant(appDb, c.orgId, (tx) => finishScan(tx, scanId));
      return { done: true };
    }

    // Spend guard: what is left of the cap, minus what calls in flight may cost.
    let remaining = c.simulated ? Infinity : (await tenant(appDb, c.orgId, budgetState)).remainingUsd;
    let capHit = false;
    const perAnswer = (e: EngineId) =>
      c.simulated ? 0 : typicalAnswerCost(e, c.settings.claude_model) + (c.scoringKey ? estimateCost("claude-haiku-5-5", TYPICAL_SCORING) : 0);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(0, deadline - Date.now() - 1_500));
    const queues = new Map<EngineId, Slot[]>();
    for (const s of pending) if (isEngineId(s.engine)) queues.set(s.engine, [...(queues.get(s.engine) ?? []), s]);
    let started = 0;

    const lane = async (engine: EngineId) => {
      const queue = queues.get(engine)!;
      const need = c.simulated ? 0 : START_MS[engine] + (c.scoringKey ? SCORING_MS : 0);
      for (;;) {
        const slot = queue.shift();
        if (!slot) return;
        if (controller.signal.aborted || deadline - Date.now() < need) return;
        if (!c.simulated && !c.keys[engine]) {
          // Key rejected earlier in this run; the remaining slots were already closed.
          continue;
        }
        const reserve = perAnswer(engine);
        if (reserve > remaining) {
          capHit = true;
          return;
        }
        remaining -= reserve;
        started++;
        const { costUsd } = await fillSlot(appDb, c, slot, controller.signal);
        remaining += reserve - costUsd;
      }
    };
    try {
      await Promise.all([...queues.keys()].flatMap((engine) => Array.from({ length: PER_ENGINE_CONCURRENCY }, () => lane(engine))));
    } finally {
      clearTimeout(timer);
    }

    return tenant(appDb, c.orgId, async (tx) => {
      const scan = await tx.maybe<{ status: string }>(`select status from geo_scans where id = $1 for update`, [scanId]);
      if (scan?.status !== "running") return { done: true as const };
      if (capHit && started === 0) {
        await skipPending(tx, scanId, "Skipped: the monthly AI spending cap was reached");
        await finishScan(tx, scanId, "Stopped early: the monthly AI spending cap was reached");
        return { done: true as const };
      }
      const left = await tx.one<{ n: number }>(`select count(*) as n from geo_responses where scan_id = $1 and status = 'pending'`, [scanId]);
      if (left.n > 0) return { continue: true as const, delayMs: 0 };
      await finishScan(tx, scanId);
      return { done: true as const };
    });
  };
}

/** Scheduled scans: the schedule queues this job, which starts a scan like the Run button does. */
export function geoScheduleHandler(): JobHandler {
  return async ({ job, appDb }) => {
    const websiteId = String((job.payload as { websiteId?: unknown })?.websiteId ?? job.websiteId ?? "");
    if (!job.organizationId) return { done: true };
    await tenant(appDb, job.organizationId, async (tx) => {
      const site = await tx.maybe(`select id from websites where id = $1`, [websiteId]);
      if (!site) return;
      try {
        await createScan(tx, { websiteId, trigger: "schedule", userId: null });
      } catch (err) {
        if (!(err instanceof ScanRefused)) throw err;
        await audit(tx, tx.orgId, "system", null, "geo.scheduled_scan_skipped", "website", websiteId, { reason: err.message });
      }
    });
    return { done: true };
  };
}
