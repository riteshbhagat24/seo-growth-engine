import { Bot } from "lucide-react";
import { can } from "@sge/core";
import { geoHome, MAX_ATTEMPTS } from "@sge/geo";
import { ActionForm, SubmitButton } from "@/components/form";
import { LiveCrawl } from "@/components/live-crawl";
import { Alert, Badge, Card, CardHeader, EmptyState, LinkButton } from "@/components/ui";
import { db } from "@/lib/db";
import { lockedSection } from "@/lib/plan";
import { currentActor, requireWorkspace } from "@/lib/session";
import { cancelScanAction, startScanAction } from "../actions";
import { EngineName, scanDate, usd } from "../ui";

export const maxDuration = 60;

const STATUS: Record<string, { label: string; tone: "neutral" | "success" | "warning" | "danger" | "brand" }> = {
  running: { label: "Running", tone: "brand" },
  done: { label: "Done", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
  cancelled: { label: "Stopped", tone: "neutral" }
};

export default async function ScansPage({ params }: PageProps<"/w/[slug]/websites/[websiteId]/ai/scans">) {
  const { slug, websiteId } = await params;
  const locked = await lockedSection(slug, "ai");
  if (locked) return locked;
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  const home = await geoHome(db(), actor, access, websiteId);
  const base = `/w/${slug}/websites/${websiteId}/ai`;
  const canRun = can(access.role, "work.run");
  const running = home.running;

  if (!home.settings) {
    return (
      <EmptyState icon={<Bot className="size-5" />} title="Set up tracking first" action={<LinkButton href={`${base}/settings`}>Set up tracking</LinkButton>}>
        Add the brand name and choose engines, then add the prompts to ask.
      </EmptyState>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {running && <LiveCrawl url={`/api/w/${slug}/websites/${websiteId}/geo/scans/${running.id}`} active />}
      <Card>
        <CardHeader
          title="Run a scan"
          description={`Asks every active prompt on each engine ${home.settings.runs_per_prompt}× and scores the answers.`}
          actions={
            canRun && !running && home.next ? (
              <ActionForm action={startScanAction.bind(null, slug, websiteId)}>
                <SubmitButton pending="Starting…">Run scan now</SubmitButton>
              </ActionForm>
            ) : null
          }
        />
        {home.settings.mode === "simulated" && (
          <div className="mt-3">
            <Alert tone="warning">This website is in simulated mode: answers are made up and free. Switch to live in Settings to ask the real engines.</Alert>
          </div>
        )}
        {!home.prompts ? (
          <p className="mt-3 text-sm text-muted">
            Add prompts on the <a className="underline" href={`${base}/prompts`}>Prompts</a> tab first.
          </p>
        ) : !home.next ? (
          <p className="mt-3 text-sm text-muted">
            None of the chosen engines has an API key. Add one under <a className="underline" href={`/w/${slug}/settings/integrations`}>Settings → Integrations</a>, or use
            simulated mode.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th className="py-1.5 font-medium">Engine</th>
                  <th className="py-1.5 text-right font-medium">Answers</th>
                  <th className="py-1.5 text-right font-medium">Estimated cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {home.next.estimate.byEngine.map((e) => (
                  <tr key={e.engine}>
                    <td className="py-1.5">
                      <EngineName engine={e.engine} />
                    </td>
                    <td className="py-1.5 text-right tabular-nums">{e.answers}</td>
                    <td className="py-1.5 text-right tabular-nums">{usd(e.costUsd)}</td>
                  </tr>
                ))}
                <tr className="font-medium">
                  <td className="py-1.5">Total</td>
                  <td className="py-1.5 text-right tabular-nums">{home.next.estimate.answers}</td>
                  <td className="py-1.5 text-right tabular-nums">{usd(home.next.estimate.costUsd)}</td>
                </tr>
              </tbody>
            </table>
            <p className="mt-2 text-xs text-subtle">
              Rough estimate from list prices{home.scoring === "claude" ? ", including Claude Haiku scoring" : ""}. {usd(home.budget.remainingUsd)} of this
              month&apos;s {usd(home.budget.budgetUsd)} cap is left.{home.settings.mode === "live" && " Engines without a key are skipped."}
            </p>
          </div>
        )}
      </Card>

      <Card className="p-0">
        <div className="p-5 pb-3">
          <CardHeader title="Scan history" description={`An answer that times out or hits a rate limit is retried up to ${MAX_ATTEMPTS} times.`} />
        </div>
        {home.scans.length === 0 ? (
          <p className="px-5 pb-5 text-sm text-muted">No scans yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-y border-border bg-surface-2 text-left text-xs text-muted">
                <tr>
                  <th className="px-5 py-2 font-medium">Started (IST)</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Engines</th>
                  <th className="px-3 py-2 text-right font-medium">Answers</th>
                  <th className="px-3 py-2 text-right font-medium">Failed</th>
                  <th className="px-3 py-2 text-right font-medium">Cost</th>
                  <th className="px-5 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {home.scans.map((s) => (
                  <tr key={s.id} className="align-top">
                    <td className="px-5 py-2.5">
                      <div>{scanDate(s.created_at)}</div>
                      <div className="text-xs text-subtle">
                        {s.trigger === "schedule" ? "Scheduled" : "Manual"}
                        {s.simulated && " · simulated"}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge tone={STATUS[s.status]?.tone ?? "neutral"}>{STATUS[s.status]?.label ?? s.status}</Badge>
                      {s.error && <div className="mt-1 max-w-xs text-xs text-muted">{s.error}</div>}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap gap-x-3 gap-y-1">
                        {s.engines.map((e) => (
                          <EngineName key={e} engine={e} />
                        ))}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {s.done_jobs} / {s.total_jobs}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{s.failed_jobs || "–"}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{usd(s.cost_usd)}</td>
                    <td className="px-5 py-2.5 text-right">
                      {s.status === "running" && canRun ? (
                        <ActionForm action={cancelScanAction.bind(null, slug, websiteId, s.id)} compact>
                          <SubmitButton variant="secondary" size="sm" pending="Stopping…">
                            Stop
                          </SubmitButton>
                        </ActionForm>
                      ) : s.done_jobs > 0 ? (
                        <div className="flex justify-end gap-3 text-xs">
                          <a className="text-brand hover:underline" href={`${base}?scan=${s.id}`}>
                            View
                          </a>
                          <a className="text-brand hover:underline" href={`${base}/reports?scan=${s.id}`}>
                            Report
                          </a>
                          <a className="text-brand hover:underline" href={`/api/w/${slug}/websites/${websiteId}/geo/scans/${s.id}/csv`}>
                            CSV
                          </a>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
