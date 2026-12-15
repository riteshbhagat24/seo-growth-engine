import { can } from "@sge/core";
import { enginesIn, geoScanReport, listCompetitors, MAX_COMPETITORS, subset, summarize } from "@sge/geo";
import { ActionForm, SubmitButton } from "@/components/form";
import { Badge, Card, CardHeader, Field, Input } from "@/components/ui";
import { db } from "@/lib/db";
import { lockedSection } from "@/lib/plan";
import { currentActor, requireWorkspace } from "@/lib/session";
import { addCompetitorAction, setCompetitorActiveAction } from "../actions";
import { EngineName, Meter, pct, rank, ReportHeader, ScanPicker, SimulatedBadge } from "../ui";

export default async function CompetitorsPage({ params, searchParams }: PageProps<"/w/[slug]/websites/[websiteId]/ai/competitors">) {
  const { slug, websiteId } = await params;
  const locked = await lockedSection(slug, "ai");
  if (locked) return locked;
  const scanParam = (await searchParams).scan;
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  const [competitors, report] = await Promise.all([
    listCompetitors(db(), actor, access, websiteId),
    geoScanReport(db(), actor, access, websiteId, typeof scanParam === "string" ? scanParam : null)
  ]);
  const base = `/w/${slug}/websites/${websiteId}/ai`;
  const canEdit = can(access.role, "work.run");
  const active = competitors.filter((c) => c.active);
  const engines = report ? enginesIn(report.data) : [];
  const perEngine = report
    ? engines.map((e) => ({ engine: e, s: summarize(subset(report.data, (r) => r.engine === e), report.entities) }))
    : [];
  const overall = report ? summarize(report.data, report.entities) : null;

  return (
    <div className="flex flex-col gap-6">
      <ReportHeader title="Competitors" description="Who AI engines recommend alongside or instead of you.">
        {report && <SimulatedBadge show={report.current.simulated} />}
        {report && <ScanPicker scans={report.scans} current={report.current.id} path={`${base}/competitors`} />}
      </ReportHeader>

      {overall && (
        <Card className="p-0">
          <div className="p-5 pb-3">
            <CardHeader title="Visibility by engine" description="Share of each engine's answers that mention each brand." />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-y border-border bg-surface-2 text-left text-xs text-muted">
                <tr>
                  <th className="px-5 py-2 font-medium">Brand</th>
                  <th className="px-3 py-2 font-medium">All engines</th>
                  {engines.map((e) => (
                    <th key={e} className="px-3 py-2 font-medium">
                      <EngineName engine={e} />
                    </th>
                  ))}
                  <th className="px-5 py-2 text-right font-medium">Avg rank</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {overall.entities.map((e) => (
                  <tr key={e.key} className={e.type === "brand" ? "bg-brand/5" : undefined}>
                    <td className="px-5 py-2 font-medium">
                      {e.name} {e.type === "brand" && <Badge tone="brand">You</Badge>}
                    </td>
                    <td className="w-40 px-3 py-2">
                      <Meter value={e.visibility} />
                    </td>
                    {perEngine.map(({ engine, s }) => (
                      <td key={engine} className="px-3 py-2 tabular-nums">
                        {pct(s.entities.find((x) => x.key === e.key)?.visibility)}
                      </td>
                    ))}
                    <td className="px-5 py-2 text-right tabular-nums">{rank(e.avgRank)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Card className="p-0">
        <div className="p-5 pb-3">
          <CardHeader title="Tracked competitors" description={`${active.length} of ${MAX_COMPETITORS}. Switching one off hides it from reports; its history is kept.`} />
        </div>
        {competitors.length === 0 ? (
          <p className="px-5 pb-5 text-sm text-muted">None yet.</p>
        ) : (
          <ul className="divide-y divide-border border-t border-border">
            {competitors.map((c) => (
              <li key={c.id} className={`flex flex-wrap items-center justify-between gap-3 px-5 py-2.5 text-sm ${c.active ? "" : "opacity-60"}`}>
                <div className="min-w-0">
                  <span className="font-medium">{c.name}</span>
                  {c.domain && <span className="ml-2 text-muted">{c.domain}</span>}
                  {c.aliases.length > 0 && <span className="ml-2 text-xs text-subtle">also: {c.aliases.join(", ")}</span>}
                  {!c.active && (
                    <span className="ml-2">
                      <Badge tone="warning">Off</Badge>
                    </span>
                  )}
                </div>
                {canEdit && (
                  <ActionForm key={String(c.active)} action={setCompetitorActiveAction.bind(null, slug, websiteId, c.id, !c.active)} compact>
                    <SubmitButton variant="ghost" size="sm" pending="…">
                      {c.active ? "Stop tracking" : "Track again"}
                    </SubmitButton>
                  </ActionForm>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {canEdit && (
        <Card>
          <CardHeader title="Add a competitor" description="Their website lets us count when answers cite them." />
          <ActionForm action={addCompetitorAction.bind(null, slug, websiteId)} className="mt-3 grid gap-3 sm:grid-cols-3">
            <Field label="Name" htmlFor="name">
              <Input id="name" name="name" required maxLength={80} />
            </Field>
            <Field label="Website (optional)" htmlFor="domain" hint="e.g. example.com">
              <Input id="domain" name="domain" maxLength={253} />
            </Field>
            <Field label="Other names (optional)" htmlFor="aliases" hint="Comma-separated">
              <Input id="aliases" name="aliases" />
            </Field>
            <div className="sm:col-span-3">
              <SubmitButton pending="Adding…">Add competitor</SubmitButton>
            </div>
          </ActionForm>
        </Card>
      )}
    </div>
  );
}
