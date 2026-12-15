// Alerts: each finished scan is compared with the previous finished scan and
// checked against six rules. Results are stored once per scan, rule and subject
// (dedupe_key), so checking a scan again adds nothing new.
import type { Db } from "@sge/db";
import type { JobHandler } from "@sge/jobs";
import { ENGINES, type EngineId } from "./engines";
import { brandOf, enginesIn, promptVisibility, shared, subset, summarize, type ScanData } from "./metrics";
import { loadEntities, loadScanData, loadSettings } from "./scans";
import { SqlTx, tenant } from "./sql";
import { rankLabel } from "./util";
import type { Entity } from "./types";

/** Kept in step with the geo_alerts check constraint (schema GEO_ALERT_TYPES; a unit test compares them). */
export const ALERT_TYPES = ["visibility_drop", "engine_drop", "competitor_overtakes", "position_slip", "prompt_lost", "failed_requests"] as const;
export type AlertType = (typeof ALERT_TYPES)[number];
export type AlertSeverity = "critical" | "warning" | "info";
export const isAlertType = (v: unknown): v is AlertType => typeof v === "string" && (ALERT_TYPES as readonly string[]).includes(v);

export interface AlertRuleInfo {
  label: string;
  description: string;
  /** Default threshold; null when the rule has none. */
  threshold: number | null;
  unit: string | null;
  min: number;
  max: number;
  step: number;
}

export const ALERT_RULES: Record<AlertType, AlertRuleInfo> = {
  visibility_drop: {
    label: "Visibility drops",
    description: "Your share of answers that mention you falls by at least this many points since the previous scan.",
    threshold: 5,
    unit: "points",
    min: 1,
    max: 100,
    step: 1
  },
  engine_drop: {
    label: "One engine drops",
    description: "Any single engine mentions you less often, by at least this many points.",
    threshold: 8,
    unit: "points",
    min: 1,
    max: 100,
    step: 1
  },
  competitor_overtakes: {
    label: "Competitor overtakes you",
    description: "A tracked competitor is now mentioned more often than you, after being level or behind.",
    threshold: null,
    unit: null,
    min: 0,
    max: 0,
    step: 1
  },
  position_slip: {
    label: "Position slips",
    description: "Your average position in ranked lists gets worse by at least this many places.",
    threshold: 0.5,
    unit: "places",
    min: 0.1,
    max: 10,
    step: 0.1
  },
  prompt_lost: {
    label: "Prompt lost",
    description: "A prompt that mentioned you in the previous scan doesn't mention you in any answer now.",
    threshold: null,
    unit: null,
    min: 0,
    max: 0,
    step: 1
  },
  failed_requests: {
    label: "Failed answers",
    description: "The scan finishes with at least this many answers that failed (usually a key or rate-limit problem).",
    threshold: 1,
    unit: "answers",
    min: 1,
    max: 10_000,
    step: 1
  }
};

export interface AlertRule {
  type: AlertType;
  enabled: boolean;
  threshold: number | null;
}

/** More lost prompts than this in one scan become a single alert. */
const LOST_PROMPTS_GROUP = 5;

export interface AlertDraft {
  type: AlertType;
  severity: AlertSeverity;
  title: string;
  detail: string;
  /** Page inside the AI visibility section ("engines?scan=…", or "?scan=…" for the overview). */
  link: string | null;
  /** What the alert is about, for the dedupe key (engine, competitor, prompt…). */
  subject: string;
}

export interface AlertInput {
  scan: { id: string; status: string; failed_jobs: number; total_jobs: number };
  previous: { id: string } | null;
  data: ScanData;
  previousData: ScanData | null;
  entities: Entity[];
  prompts: Map<string, string>;
  rules: AlertRule[];
}

const points = (x: number) => `${Math.round(x)} point${Math.round(x) === 1 ? "" : "s"}`;
const pctText = (x: number | null) => (x === null ? "–" : `${Math.round(x * 100)}%`);
const quote = (text: string, max = 90) => `“${text.length > max ? `${text.slice(0, max - 1)}…` : text}”`;

/** Severity for a drop: critical at twice the threshold or more. */
function dropSeverity(drop: number, threshold: number): AlertSeverity {
  return threshold > 0 && drop >= 2 * threshold ? "critical" : "warning";
}

/** The alerts one finished scan raises. Pure, so the rules are easy to test. */
export function evaluateAlerts(input: AlertInput): AlertDraft[] {
  const { scan } = input;
  const rule = (t: AlertType) => input.rules.find((r) => r.type === t) ?? { type: t, enabled: true, threshold: ALERT_RULES[t].threshold };
  const limit = (t: AlertType) => {
    const r = rule(t);
    return r.enabled ? (r.threshold ?? ALERT_RULES[t].threshold ?? 0) : null;
  };
  const out: AlertDraft[] = [];
  const q = `scan=${scan.id}`;

  if (scan.status !== "done" && scan.status !== "failed") return out;

  const failedMin = limit("failed_requests");
  if (failedMin !== null && scan.failed_jobs >= Math.max(1, failedMin)) {
    out.push({
      type: "failed_requests",
      severity: scan.failed_jobs * 2 >= scan.total_jobs ? "critical" : "warning",
      title: `${scan.failed_jobs} of ${scan.total_jobs} answers failed`,
      detail:
        scan.status === "failed"
          ? "No engine returned an answer. Check the engine keys under Settings → Integrations."
          : "Failed answers aren't counted in the results. This is usually a missing or expired key, or an engine's rate limit.",
      link: `answers?${q}&status=error`,
      subject: "scan"
    });
  }
  // Failed scans only raise the failed-answers alert; comparisons need a finished previous scan.
  if (scan.status !== "done" || !input.previous || !input.previousData) return out;

  const both = shared(input.data, input.previousData);
  if (!both.current.responses.length) return out;
  const scope = both.partial ? " (on the prompts and engines both scans asked)" : "";
  const now = summarize(both.current, input.entities);
  const before = summarize(both.previous, input.entities);
  const brand = brandOf(now);
  const brandBefore = brandOf(before);

  const visMin = limit("visibility_drop");
  if (visMin !== null && brand.visibility !== null && brandBefore.visibility !== null) {
    const drop = (brandBefore.visibility - brand.visibility) * 100;
    if (drop > 0 && drop >= visMin) {
      out.push({
        type: "visibility_drop",
        severity: dropSeverity(drop, visMin),
        title: `Visibility fell ${points(drop)}`,
        detail: `${brand.name} was mentioned in ${pctText(brand.visibility)} of answers, down from ${pctText(brandBefore.visibility)} in the previous scan${scope}.`,
        link: `?${q}`,
        subject: "brand"
      });
    }
  }

  // With one engine, an engine drop is the same thing as the visibility drop.
  const engineMin = limit("engine_drop");
  const engines = enginesIn(both.current);
  if (engineMin !== null && engines.length > 1) {
    for (const engine of engines) {
      const a = brandOf(summarize(subset(both.current, (r) => r.engine === engine), input.entities));
      const b = brandOf(summarize(subset(both.previous, (r) => r.engine === engine), input.entities));
      if (a.visibility === null || b.visibility === null) continue;
      const drop = (b.visibility - a.visibility) * 100;
      if (drop > 0 && drop >= engineMin) {
        const label = ENGINES[engine as EngineId].label;
        out.push({
          type: "engine_drop",
          severity: dropSeverity(drop, engineMin),
          title: `${label} mentions you ${points(drop)} less`,
          detail: `${label} mentioned ${brand.name} in ${pctText(a.visibility)} of its answers, down from ${pctText(b.visibility)}${scope}.`,
          link: `engines?${q}`,
          subject: engine
        });
      }
    }
  }

  if (rule("competitor_overtakes").enabled && brand.visibility !== null && brandBefore.visibility !== null) {
    const trackedBefore = new Set(both.previous.mentions.map((m) => m.entity_key));
    for (const c of now.entities) {
      if (c.type !== "competitor" || !trackedBefore.has(c.key)) continue;
      const was = before.entities.find((e) => e.key === c.key);
      if (c.visibility === null || was?.visibility == null) continue;
      if (c.visibility > brand.visibility && was.visibility <= brandBefore.visibility) {
        out.push({
          type: "competitor_overtakes",
          severity: "warning",
          title: `${c.name} is now ahead of you`,
          detail: `${c.name} was mentioned in ${pctText(c.visibility)} of answers and ${brand.name} in ${pctText(brand.visibility)}. In the previous scan: ${pctText(was.visibility)} against ${pctText(brandBefore.visibility)}${scope}.`,
          link: `competitors?${q}`,
          subject: c.key
        });
      }
    }
  }

  const slipMin = limit("position_slip");
  if (slipMin !== null && brand.avgRank !== null && brandBefore.avgRank !== null) {
    const slip = brand.avgRank - brandBefore.avgRank;
    if (slip > 0 && slip >= slipMin - 1e-9) {
      out.push({
        type: "position_slip",
        severity: dropSeverity(slip, slipMin),
        title: `Average position slipped to ${rankLabel(brand.avgRank)}`,
        detail: `When answers list options, ${brand.name} now appears at ${rankLabel(brand.avgRank)} on average, down from ${rankLabel(brandBefore.avgRank)}${scope}.`,
        link: `answers?${q}&brand=yes`,
        subject: "brand"
      });
    }
  }

  if (rule("prompt_lost").enabled) {
    const nowByPrompt = promptVisibility(both.current);
    const beforeByPrompt = promptVisibility(both.previous);
    const lost: { id: string; text: string; was: { n: number; mentions: number }; n: number }[] = [];
    for (const [id, was] of beforeByPrompt) {
      const cur = nowByPrompt.get(id);
      if (!cur || cur.n === 0 || was.mentions === 0 || cur.mentions > 0) continue;
      lost.push({ id, text: input.prompts.get(id) ?? "A prompt", was, n: cur.n });
    }
    lost.sort((a, b) => b.was.mentions / b.was.n - a.was.mentions / a.was.n || a.text.localeCompare(b.text));
    if (lost.length > LOST_PROMPTS_GROUP) {
      out.push({
        type: "prompt_lost",
        severity: "warning",
        title: `${lost.length} prompts no longer mention you`,
        detail: `Each mentioned ${brand.name} in the previous scan and none of their answers do now, including ${lost
          .slice(0, 3)
          .map((l) => quote(l.text, 70))
          .join(", ")}.`,
        link: `prompts?${q}`,
        subject: "group"
      });
    } else {
      for (const l of lost) {
        out.push({
          type: "prompt_lost",
          severity: l.was.mentions * 2 >= l.was.n ? "warning" : "info",
          title: `No longer mentioned for ${quote(l.text)}`,
          detail: `${l.was.mentions} of ${l.was.n} answers mentioned ${brand.name} in the previous scan; none of ${l.n} do now.`,
          link: `answers?${q}&prompt=${l.id}`,
          subject: l.id
        });
      }
    }
  }
  return out;
}

/* ─────────────────────────── Storing and running ─────────────────────────── */

export async function loadAlertRules(tx: SqlTx, websiteId: string): Promise<AlertRule[]> {
  const rows = await tx.q<{ type: string; enabled: boolean; threshold: string | null }>(
    `select type, enabled, threshold from geo_alert_rules where website_id = $1`,
    [websiteId]
  );
  return ALERT_TYPES.map((type) => {
    const row = rows.find((r) => r.type === type);
    const dflt = ALERT_RULES[type].threshold;
    return {
      type,
      enabled: row ? row.enabled : true,
      threshold: dflt === null ? null : row?.threshold != null ? Number(row.threshold) : dflt
    };
  });
}

/** Checks one finished scan; returns how many new alerts were stored. */
export async function checkScanAlerts(tx: SqlTx, scanId: string, o: { markRead?: boolean } = {}): Promise<number> {
  const scan = await tx.maybe<{ id: string; website_id: string; status: string; simulated: boolean; created_at: Date; failed_jobs: number; total_jobs: number }>(
    `select id, website_id, status, simulated, created_at, failed_jobs, total_jobs from geo_scans where id = $1`,
    [scanId]
  );
  if (!scan || (scan.status !== "done" && scan.status !== "failed")) return 0;
  const settings = await loadSettings(tx, scan.website_id);
  if (!settings) return 0;
  const previous = await tx.maybe<{ id: string }>(
    `select id from geo_scans where website_id = $1 and status = 'done' and created_at < $2 order by created_at desc limit 1`,
    [scan.website_id, scan.created_at]
  );
  const prompts = await tx.q<{ id: string; text: string }>(`select id, text from geo_prompts where website_id = $1`, [scan.website_id]);
  const drafts = evaluateAlerts({
    scan,
    previous,
    data: scan.status === "done" ? await loadScanData(tx, scan.id) : { responses: [], mentions: [], citations: [] },
    previousData: previous && scan.status === "done" ? await loadScanData(tx, previous.id) : null,
    entities: await loadEntities(tx, scan.website_id, settings),
    prompts: new Map(prompts.map((p) => [p.id, p.text])),
    rules: await loadAlertRules(tx, scan.website_id)
  });
  let added = 0;
  for (const d of drafts) {
    const row = await tx.maybe(
      `insert into geo_alerts (organization_id, website_id, scan_id, type, severity, title, detail, link, dedupe_key, simulated, scan_date, read_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, case when $12::boolean then now() end)
       on conflict (website_id, dedupe_key) do nothing
       returning id`,
      [tx.orgId, scan.website_id, scan.id, d.type, d.severity, d.title, d.detail, d.link, `${scan.id}:${d.type}:${d.subject}`, scan.simulated, scan.created_at, !!o.markRead]
    );
    if (row) added++;
  }
  await tx.exec(`update geo_scans set alerts_checked_at = now() where id = $1`, [scan.id]);
  return added;
}

/** Scans checked the first time a website's alerts run, so history isn't empty. */
const BACKFILL_SCANS = 12;

/**
 * Checks a scan, after any earlier scans that were never checked (the first
 * run on a website with history). Alerts from those earlier scans are stored
 * as read, so only the latest scan's alerts show as new.
 */
export async function checkWithHistory(tx: SqlTx, scanId: string): Promise<number> {
  const scan = await tx.maybe<{ website_id: string; created_at: Date }>(`select website_id, created_at from geo_scans where id = $1`, [scanId]);
  if (!scan) return 0;
  const older = await tx.q<{ id: string }>(
    `select id from geo_scans
     where website_id = $1 and created_at < $2 and alerts_checked_at is null and status in ('done', 'failed')
     order by created_at desc limit ${BACKFILL_SCANS - 1}`,
    [scan.website_id, scan.created_at]
  );
  for (const s of older.reverse()) await checkScanAlerts(tx, s.id, { markRead: true });
  return checkScanAlerts(tx, scanId);
}

export function geoAlertsHandler(): JobHandler {
  return async ({ job, appDb }) => {
    const scanId = (job.payload as { scanId?: unknown }).scanId;
    if (!job.organizationId || typeof scanId !== "string") return { done: true };
    await tenant(appDb as Db, job.organizationId, (tx) => checkWithHistory(tx, scanId));
    return { done: true };
  };
}
