import { ENGINES, enginesIn, geoScanReport, isEngineId, subset, topDomains } from "@sge/geo";
import { Badge, Card, CardHeader, Segmented } from "@/components/ui";
import { db } from "@/lib/db";
import { lockedSection } from "@/lib/plan";
import { currentActor, requireWorkspace } from "@/lib/session";
import { NoScanYet, pct, ReportHeader, ScanPicker, SimulatedBadge } from "../ui";

export default async function CitationsPage({ params, searchParams }: PageProps<"/w/[slug]/websites/[websiteId]/ai/citations">) {
  const { slug, websiteId } = await params;
  const locked = await lockedSection(slug, "ai");
  if (locked) return locked;
  const sp = await searchParams;
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  const report = await geoScanReport(db(), actor, access, websiteId, typeof sp.scan === "string" ? sp.scan : null);
  const base = `/w/${slug}/websites/${websiteId}/ai`;
  if (!report) return <NoScanYet base={base} hasSettings />;

  const engine = typeof sp.engine === "string" && isEngineId(sp.engine) ? sp.engine : null;
  const data = engine ? subset(report.data, (r) => r.engine === engine) : report.data;
  const domains = topDomains(data, 30);
  const nameOf = (key: string | null) => (key ? report.entities.find((e) => e.key === key)?.name : null);
  const ownMap = new Map<string, Set<string>>();
  for (const c of data.citations) {
    if (c.kind !== "cited" || c.owner_key !== "brand") continue;
    ownMap.set(c.url, (ownMap.get(c.url) ?? new Set<string>()).add(c.response_id));
  }
  const ownPages = [...ownMap.entries()].map(([url, ids]) => ({ url, answers: ids.size })).sort((a, b) => b.answers - a.answers || a.url.localeCompare(b.url));
  const engines = enginesIn(report.data);
  const path = `${base}/citations`;
  const scanQ = `scan=${report.current.id}`;
  const sources = data.citations.filter((c) => c.kind === "source").length;

  return (
    <div className="flex flex-col gap-6">
      <ReportHeader title="Citations" description="The pages AI engines link to as sources. Being cited is how answers send people to a site.">
        <SimulatedBadge show={report.current.simulated} />
        <ScanPicker scans={report.scans} current={report.current.id} path={path} extra={engine ? `&engine=${engine}` : ""} />
      </ReportHeader>
      <Segmented
        label="Engine"
        current={engine ?? "all"}
        items={[{ key: "all", label: "All engines", href: `${path}?${scanQ}` }, ...engines.map((e) => ({ key: e, label: ENGINES[e].label, href: `${path}?${scanQ}&engine=${e}` }))]}
      />

      <Card>
        <CardHeader title="Your cited pages" description={`Pages on ${report.website.domain} that answers linked to.`} />
        {ownPages.length ? (
          <ul className="mt-3 divide-y divide-border text-sm">
            {ownPages.map((p) => (
              <li key={p.url} className="flex items-center justify-between gap-3 py-1.5">
                <a href={p.url} target="_blank" rel="noreferrer noopener" className="break-all text-brand hover:underline">
                  {p.url}
                </a>
                <span className="shrink-0 text-muted tabular-nums">{p.answers} answers</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-muted">No answer in this scan links to your site yet.</p>
        )}
      </Card>

      <Card className="p-0">
        <div className="p-5 pb-3">
          <CardHeader title="Most-cited sites" description={`Share of ${data.responses.length} answers that cite each site.${sources ? ` ${sources} more pages were read without being cited.` : ""}`} />
        </div>
        {domains.length === 0 ? (
          <p className="px-5 pb-5 text-sm text-muted">No cited links.</p>
        ) : (
          <ul className="divide-y divide-border border-t border-border">
            {domains.map((d) => (
              <li key={d.domain} className="px-5 py-2.5 text-sm">
                <details>
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
                    <span className="min-w-0 break-all">
                      {d.domain}{" "}
                      {d.ownerKey && <Badge tone={d.ownerKey === "brand" ? "brand" : "neutral"}>{nameOf(d.ownerKey) ?? "Tracked"}</Badge>}
                    </span>
                    <span className="shrink-0 tabular-nums text-muted">
                      {pct(d.share)} <span className="text-xs text-subtle">({d.answers})</span>
                    </span>
                  </summary>
                  <ul className="mt-2 flex flex-col gap-1 pl-3 text-xs">
                    {d.pages.map((p) => (
                      <li key={p.url} className="flex justify-between gap-3">
                        <a href={p.url} target="_blank" rel="noreferrer noopener" className="break-all text-brand hover:underline">
                          {p.title || p.url}
                        </a>
                        <span className="shrink-0 text-muted">{p.answers}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
