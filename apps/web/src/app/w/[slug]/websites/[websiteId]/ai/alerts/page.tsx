import Link from "next/link";
import { BellRing } from "lucide-react";
import { can } from "@sge/core";
import { ALERT_RULES, ALERT_TYPES, listAlerts, type AlertRow } from "@sge/geo";
import { ActionForm, SubmitButton, type FormAction } from "@/components/form";
import { Badge, buttonClass, Card, CardHeader, cx, EmptyState, Input, Select } from "@/components/ui";
import { db } from "@/lib/db";
import { lockedSection } from "@/lib/plan";
import { currentActor, requireWorkspace } from "@/lib/session";
import { markAlertReadAction, markAllAlertsReadAction, recheckAlertsAction, saveAlertRulesAction } from "../actions";
import { ReportHeader, scanDate } from "../ui";

const SEVERITY = {
  critical: { label: "Critical", tone: "danger" },
  warning: { label: "Warning", tone: "warning" },
  info: { label: "Info", tone: "neutral" }
} as const;

const one = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : null);

/** Alert links are stored relative to the AI visibility section. */
const alertHref = (base: string, link: string | null) => (!link ? null : link.startsWith("?") ? `${base}${link}` : `${base}/${link}`);

export default async function AlertsPage({ params, searchParams }: PageProps<"/w/[slug]/websites/[websiteId]/ai/alerts">) {
  const { slug, websiteId } = await params;
  const locked = await lockedSection(slug, "ai");
  if (locked) return locked;
  const sp = await searchParams;
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  const filters = { type: one(sp.type), unread: one(sp.unread) === "1", page: Number(one(sp.page) ?? 1) || 1 };
  const result = await listAlerts(db(), actor, access, websiteId, filters);
  const base = `/w/${slug}/websites/${websiteId}/ai`;
  const canRun = can(access.role, "work.run");
  const canManage = can(access.role, "websites.manage");
  const qs = (page: number) => {
    const u = new URLSearchParams();
    if (filters.type) u.set("type", filters.type);
    if (filters.unread) u.set("unread", "1");
    if (page > 1) u.set("page", String(page));
    const s = u.toString();
    return s ? `?${s}` : "?";
  };

  return (
    <div className="flex flex-col gap-6">
      <ReportHeader
        title="Alerts"
        description="Each finished scan is compared with the previous one and checked against the rules below. Alerts show here in the app."
      >
        {canRun && result.unread > 0 && (
          <ActionForm action={markAllAlertsReadAction.bind(null, slug, websiteId)} compact>
            <SubmitButton variant="secondary" pending="Marking…">
              Mark all read
            </SubmitButton>
          </ActionForm>
        )}
        {canRun && result.latestScan && (
          <ActionForm action={recheckAlertsAction.bind(null, slug, websiteId)} compact>
            <SubmitButton variant="secondary" pending="Checking…">
              Check latest scan
            </SubmitButton>
          </ActionForm>
        )}
      </ReportHeader>

      <form method="get" className="flex flex-wrap items-end gap-2 rounded-xl border border-border bg-surface p-3 shadow-card">
        <label className="flex flex-col gap-1 text-xs text-muted">
          Rule
          <Select name="type" defaultValue={filters.type ?? ""}>
            <option value="">All rules</option>
            {ALERT_TYPES.map((t) => (
              <option key={t} value={t}>
                {ALERT_RULES[t].label}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex items-center gap-2 self-center pt-4 text-sm">
          <input type="checkbox" name="unread" value="1" defaultChecked={filters.unread} className="size-4 accent-brand" />
          Unread only
        </label>
        <button type="submit" className={buttonClass("secondary")}>
          Filter
        </button>
        <span className="ml-auto self-center text-xs text-muted">
          {result.total} alert{result.total === 1 ? "" : "s"} · {result.unread} unread
        </span>
      </form>

      {result.rows.length === 0 ? (
        <EmptyState icon={<BellRing className="size-5" />} title={filters.type || filters.unread ? "No alerts match" : "No alerts yet"}>
          {filters.type || filters.unread
            ? "Try all rules, or include read alerts."
            : result.latestScan
              ? "Nothing has crossed a rule so far. Alerts compare each scan with the one before, so they start from the second scan."
              : "Alerts start once scans have run. Each new scan is compared with the previous one."}
        </EmptyState>
      ) : (
        <ul className="flex flex-col gap-2">
          {result.rows.map((a) => (
            <AlertItem key={a.id} alert={a} href={alertHref(base, a.link)} action={canRun ? markAlertReadAction.bind(null, slug, websiteId, a.id, !a.read_at) : null} />
          ))}
        </ul>
      )}

      {result.pages > 1 && (
        <nav className="flex items-center justify-between text-sm" aria-label="Pages">
          {result.page > 1 ? (
            <Link className={buttonClass("secondary")} href={qs(result.page - 1)}>
              Newer
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted">
            Page {result.page} of {result.pages}
          </span>
          {result.page < result.pages ? (
            <Link className={buttonClass("secondary")} href={qs(result.page + 1)}>
              Older
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}

      <Card>
        <CardHeader title="Rules" description="Switch rules on or off and set how big a change has to be. Severity is critical when a change is at least twice the threshold." />
        <ActionForm action={saveAlertRulesAction.bind(null, slug, websiteId)} className="mt-2">
          <ul className="divide-y divide-border">
            {result.rules.map((r) => {
              const info = ALERT_RULES[r.type];
              return (
                <li key={r.type} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <label className="flex min-w-0 flex-1 items-start gap-3">
                    <input
                      type="checkbox"
                      name={`enabled_${r.type}`}
                      defaultChecked={r.enabled}
                      disabled={!canManage}
                      className="mt-1 size-4 shrink-0 accent-brand"
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{info.label}</span>
                      <span className="block text-xs text-muted">{info.description}</span>
                    </span>
                  </label>
                  {info.threshold !== null && (
                    <label className="flex items-center gap-2 text-sm">
                      <span className="sr-only">{info.label} threshold</span>
                      <Input
                        type="number"
                        name={`threshold_${r.type}`}
                        defaultValue={String(r.threshold ?? info.threshold)}
                        min={info.min}
                        max={info.max}
                        step={info.step}
                        required
                        disabled={!canManage}
                        className="w-24"
                      />
                      <span className="w-14 text-xs text-muted">{info.unit}</span>
                    </label>
                  )}
                </li>
              );
            })}
          </ul>
          {canManage ? (
            <div className="mt-3">
              <SubmitButton pending="Saving…">Save rules</SubmitButton>
            </div>
          ) : (
            <p className="mt-3 text-xs text-muted">Only people who manage websites can change the rules.</p>
          )}
        </ActionForm>
      </Card>
    </div>
  );
}

function AlertItem({ alert: a, href, action }: { alert: AlertRow; href: string | null; action: FormAction | null }) {
  const sev = SEVERITY[a.severity];
  const unread = !a.read_at;
  return (
    <li className={cx("rounded-xl border bg-surface p-4 shadow-card", unread ? "border-border-strong" : "border-border opacity-80")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
            <Badge tone={sev.tone}>{sev.label}</Badge>
            {unread && <Badge tone="brand">New</Badge>}
            <span>{ALERT_RULES[a.type].label}</span>
            <span aria-hidden>·</span>
            <span>Scan of {scanDate(a.scan_date)}</span>
            {a.simulated && (
              <>
                <span aria-hidden>·</span>
                <span>simulated</span>
              </>
            )}
          </div>
          <p className={cx("mt-1 break-words", unread ? "font-semibold" : "font-medium")}>{a.title}</p>
          <p className="mt-0.5 text-sm text-muted">{a.detail}</p>
        </div>
        <div className="flex items-center gap-1">
          {href && (
            <Link href={href} className={buttonClass("ghost")}>
              View
            </Link>
          )}
          {action && (
            // Keyed on the read state so the button comes back flipped once the page refreshes.
            <ActionForm key={unread ? "unread" : "read"} action={action} compact>
              <SubmitButton variant="ghost" size="sm" pending="…">
                {unread ? "Mark read" : "Mark unread"}
              </SubmitButton>
            </ActionForm>
          )}
        </div>
      </div>
    </li>
  );
}
