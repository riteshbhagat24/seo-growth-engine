import { and, eq, sql, schema, type Db, type Tx } from "@sge/db";
import type { LimitKey, Organization, PlanLimits } from "@sge/db/schema";
import { inWorkspace, requireAction, type Actor, type Member, type WorkspaceAccess } from "./context";
import { AppError } from "./errors";

const { plans, subscriptions, websites, clients, memberships, invitations } = schema;

/** -1 = unlimited. */
export const UNLIMITED = -1;

export const LIMIT_LABEL: Record<LimitKey, string> = {
  websites: "Websites",
  clients: "Clients",
  members: "Team members",
  pages_crawled_month: "Pages crawled / month",
  keywords: "Tracked keywords",
  backlinks_monitored: "Backlinks monitored",
  reports_month: "Reports / month",
  psi_runs_month: "Core Web Vitals tests / month",
  backlink_submissions_month: "Automated backlink submissions / month"
};

/** Limits counted from existing rows; the rest are metered per calendar month. */
const STOCK: LimitKey[] = ["websites", "clients", "members", "keywords", "backlinks_monitored"];
export const METERED: LimitKey[] = ["pages_crawled_month", "reports_month", "psi_runs_month", "backlink_submissions_month"];

/**
 * Plan feature (plans.features) that opens every section. A plan without it, which is what the free defaults are,
 * gives a first website and a basic audit: the health score and which problems were found, not the pages they are
 * on. The paid services check it themselves (`inPaidWorkspace`); the UI only decides what to offer.
 */
export const FULL_ACCESS = "full_access";

/** Where a workspace asks for a paid plan. There is no self-serve billing: sales switches the plan. */
export function salesEmail(): string {
  const v = process.env.SALES_EMAIL?.trim() ?? "";
  // It ends up in a mailto: link, so only a plain address is accepted.
  return /^[^\s@<>"'?&]+@[^\s@<>"'?&]+\.[^\s@<>"'?&]+$/.test(v) ? v : "hello@futureadymedia.com";
}

export const upgradeMessage = () => `This is part of a paid plan. Contact sales at ${salesEmail()} to subscribe.`;

export async function defaultPlanFor(tx: Tx, type: Organization["type"]): Promise<string> {
  const [p] = await tx
    .select({ id: plans.id })
    .from(plans)
    .where(and(eq(plans.isDefault, true), eq(plans.workspaceType, type)))
    .limit(1);
  if (!p) throw new Error(`No default plan configured for ${type} workspaces`);
  return p.id;
}

export interface PlanState {
  planId: string;
  planName: string;
  status: string;
  limits: PlanLimits;
  /** The plan opens the paid sections (see FULL_ACCESS). */
  fullAccess: boolean;
}

/** Plan limits with per-workspace overrides applied. Requires tenant context. */
export async function planState(tx: Tx, organizationId: string): Promise<PlanState> {
  const [row] = await tx
    .select({ sub: subscriptions, plan: plans })
    .from(subscriptions)
    .innerJoin(plans, eq(plans.id, subscriptions.planId))
    .where(eq(subscriptions.organizationId, organizationId));
  if (!row) throw new Error("Workspace has no subscription");
  return {
    planId: row.plan.id,
    planName: row.plan.name,
    status: row.sub.status,
    limits: { ...row.plan.limits, ...row.sub.overrides },
    // A cancelled subscription keeps its plan row but no longer opens the paid sections.
    fullAccess: row.plan.features?.[FULL_ACCESS] === true && row.sub.status !== "canceled"
  };
}

/** Throws `upgrade_required` unless the workspace's plan opens the paid sections. Requires tenant context. */
export async function requireFullAccess(tx: Tx, organizationId: string): Promise<void> {
  if (!(await planState(tx, organizationId)).fullAccess) throw new AppError("upgrade_required", upgradeMessage());
}

/** `inWorkspace` for a paid section: refuses before anything else when the plan doesn't include it. */
export function inPaidWorkspace<T>(db: Db, actor: Actor, access: WorkspaceAccess, fn: (tx: Tx, member: Member) => Promise<T>): Promise<T> {
  return inWorkspace(db, actor, access, async (tx, member) => {
    await requireFullAccess(tx, access.workspace.id);
    return fn(tx, member);
  });
}

export interface PlanAccess {
  planId: string;
  planName: string;
  fullAccess: boolean;
}

/** What the workspace's plan opens, for the UI. Any member may know; the services enforce it themselves. */
export async function planAccess(db: Db, actor: Actor, access: WorkspaceAccess): Promise<PlanAccess> {
  return inWorkspace(db, actor, access, async (tx) => {
    const { planId, planName, fullAccess } = await planState(tx, access.workspace.id);
    return { planId, planName, fullAccess };
  });
}

/** Counts across the whole workspace, regardless of the actor's client scope. */
async function stockUsage(tx: Tx, organizationId: string, key: LimitKey): Promise<number> {
  const prev = (await tx.execute<{ s: string | null }>(sql`select current_setting('app.client_scope', true) as s`)).rows[0]?.s ?? "";
  await tx.execute(sql`select set_config('app.client_scope', '*', true)`);
  try {
    const count = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;
    switch (key) {
      case "websites":
        return count(tx.select({ n: sql<number>`count(*)::int` }).from(websites).where(eq(websites.organizationId, organizationId)));
      case "clients":
        return count(
          tx.select({ n: sql<number>`count(*)::int` }).from(clients).where(and(eq(clients.organizationId, organizationId), eq(clients.status, "active")))
        );
      case "members": {
        const m = await count(tx.select({ n: sql<number>`count(*)::int` }).from(memberships).where(eq(memberships.organizationId, organizationId)));
        const i = await count(
          tx
            .select({ n: sql<number>`count(*)::int` })
            .from(invitations)
            .where(and(eq(invitations.organizationId, organizationId), eq(invitations.status, "pending"), sql`${invitations.expiresAt} > now()`))
        );
        return m + i;
      }
      case "keywords":
        return count(tx.select({ n: sql<number>`count(*)::int` }).from(schema.keywords).where(eq(schema.keywords.organizationId, organizationId)));
      case "backlinks_monitored":
        // Links the verifier monitors: submitted and awaiting publication, published, live, or lost (re-checked).
        return count(
          tx
            .select({ n: sql<number>`count(*)::int` })
            .from(schema.backlinkSubmissions)
            .where(
              and(
                eq(schema.backlinkSubmissions.organizationId, organizationId),
                sql`${schema.backlinkSubmissions.status} in ('PENDING_VERIFICATION', 'PUBLISHED', 'VERIFIED', 'LOST')`
              )
            )
        );
      default:
        return 0;
    }
  } finally {
    await tx.execute(sql`select set_config('app.client_scope', ${prev}, true)`);
  }
}

/**
 * Throws if adding `adding` more of `key` would exceed the plan. Takes a
 * per-workspace, per-limit transaction lock so concurrent requests can't both
 * slip under the limit.
 */
export async function assertWithinLimit(tx: Tx, organizationId: string, key: LimitKey, adding = 1): Promise<void> {
  if (!STOCK.includes(key)) throw new Error(`${key} is metered; use consumeUsage`);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${organizationId}:${key}`}))`);
  const { limits, planName } = await planState(tx, organizationId);
  const limit = limits[key];
  if (limit === UNLIMITED) return;
  const used = await stockUsage(tx, organizationId, key);
  if (used + adding > limit)
    throw new AppError(
      "limit_reached",
      `Your ${planName} plan allows ${limit} ${LIMIT_LABEL[key].toLowerCase()}. Remove one, or contact sales at ${salesEmail()} to add more.`
    );
}

/**
 * Atomically adds `amount` to this month's counter if it stays within the
 * plan; returns false (and changes nothing) otherwise.
 */
export async function consumeUsage(tx: Tx, organizationId: string, key: LimitKey, amount: number): Promise<boolean> {
  if (!METERED.includes(key)) throw new Error(`${key} is not metered`);
  if (!Number.isInteger(amount) || amount <= 0) throw new Error("amount must be a positive integer");
  const { limits } = await planState(tx, organizationId);
  const limit = limits[key];
  const r = await tx.execute<{ value: number }>(sql`
    insert into usage_counters (organization_id, metric, period_start, value)
    select ${organizationId}::uuid, ${key}::text, date_trunc('month', now())::date, ${amount}::bigint
    where ${limit}::bigint = -1 or ${amount}::bigint <= ${limit}::bigint
    on conflict (organization_id, metric, period_start) do update
      set value = usage_counters.value + excluded.value, updated_at = now()
      where ${limit}::bigint = -1 or usage_counters.value + excluded.value <= ${limit}::bigint
    returning value`);
  return r.rows.length === 1;
}

async function meteredUsage(tx: Tx, organizationId: string, key: LimitKey): Promise<number> {
  const r = await tx.execute<{ value: number | string }>(sql`
    select value from usage_counters
    where organization_id = ${organizationId} and metric = ${key} and period_start = date_trunc('month', now())::date`);
  return Number(r.rows[0]?.value ?? 0);
}

export interface UsageLine {
  key: LimitKey;
  label: string;
  used: number;
  limit: number;
  metered: boolean;
}

export async function usageSummary(db: Db, actor: Actor, access: WorkspaceAccess): Promise<PlanState & { lines: UsageLine[] }> {
  return inWorkspace(db, actor, access, async (tx, { role }) => {
    requireAction(role, "plan.view");
    const state = await planState(tx, access.workspace.id);
    const keys = Object.keys(LIMIT_LABEL) as LimitKey[];
    const lines: UsageLine[] = [];
    for (const key of keys) {
      const metered = METERED.includes(key);
      lines.push({
        key,
        label: LIMIT_LABEL[key],
        used: metered ? await meteredUsage(tx, access.workspace.id, key) : await stockUsage(tx, access.workspace.id, key),
        limit: state.limits[key],
        metered
      });
    }
    return { ...state, lines };
  });
}
