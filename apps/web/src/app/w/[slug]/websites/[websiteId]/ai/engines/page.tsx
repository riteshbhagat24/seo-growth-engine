import { brandOf, enginesIn, geoHistory, geoScanReport, searchStats, subset, summarize } from "@sge/geo";
import { Card, CardHeader } from "@/components/ui";
import { db } from "@/lib/db";
import { lockedSection } from "@/lib/plan";
import { currentActor, requireWorkspace } from "@/lib/session";
import { EngineName, Meter, NoScanYet, pct, PointsChange, rank, ReportHeader, ScanPicker, scanDate, SimulatedBadge } from "../ui";

export default async function EnginesPage({ params, searchParams }: PageProps<"/w/[slug]/websites/[websiteId]/ai/engines">) {
  const { slug, websiteId } = await params;
  const locked = await lockedSection(slug, "ai");
  if (locked) return locked;
  const scanParam = (await searchParams).scan;
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  const [report, history] = await Promise.all([
    geoScanReport(db(), actor, access, websiteId, typeof scanParam === "string" ? scanParam : null),
    geoHistory(db(), actor, access, websiteId, 8)
  ]);
  const base = `/w/${slug}/websites/${websiteId}/ai`;
  if (!report) return <NoScanYet base={base} hasSettings />;

  const { entities, data, previousData } = report;
  const engines = enginesIn(data);
  const rows = engines.map((engine) => {
    const d = subset(data, (r) => r.engine === engine);
    const s = summarize(d, entities);
    const p = previousData ? summarize(subset(previousData, (r) => r.engine === engine), entities) : null;
    const leader = [...s.entities].sort((a, b) => b.mentions - a.mentions)[0];
    return { engine, n: s.n, brand: brandOf(s), before: p && p.n ? brandOf(p) : null, leader: leader?.mentions ? leader : null, search: searchStats(d.responses, 3) };
  });

  return (
    <div className="flex flex-col gap-6">
      <ReportHeader title="Engines" description="How each AI engine talks about you in this scan.">
        <SimulatedBadge show={report.current.simulated} />
        <ScanPicker scans={report.scans} current={report.current.id} path={`${base}/engines`} />
      </ReportHeader>

      <div className="grid gap-4 md:grid-cols-2">
        {rows.map((r) => (
          <Card key={r.engine}>
            <div className="flex items-center justify-between">
              <h3 className="font-semibold">
                <EngineName engine={r.engine} />
              </h3>
              <span className="text-xs text-muted">{r.n} answers</span>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-xs text-muted">Visibility</dt>
                <dd className="flex items-baseline gap-2 text-lg font-semibold tabular-nums">
                  {pct(r.brand.visibility)} <PointsChange current={r.brand.visibility} previous={r.before?.visibility} />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Share of voice</dt>
                <dd className="text-lg font-semibold tabular-nums">{pct(r.brand.shareOfVoice)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Average rank</dt>
                <dd className="text-lg font-semibold tabular-nums">{rank(r.brand.avgRank)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Cited</dt>
                <dd className="text-lg font-semibold tabular-nums">{pct(r.brand.citationRate)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Positive tone</dt>
                <dd className="text-lg font-semibold tabular-nums">{pct(r.brand.positiveRate)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Most mentioned</dt>
                <dd className="truncate text-sm font-medium">{r.leader?.name ?? "–"}</dd>
              </div>
            </dl>
            <div className="mt-4 border-t border-border pt-3 text-sm">
              {r.search.total ? (
                <>
                  <div className="text-xs text-muted">
                    Searched the web in {r.search.withSearch} of {r.n} answers ({r.search.perAnswer?.toFixed(1)} searches each). Most common:
                  </div>
                  <ul className="mt-1 list-disc pl-5 text-muted">
                    {r.search.top.map((q) => (
                      <li key={q.text} className="break-words">
                        &ldquo;{q.text}&rdquo; {q.count > 1 && <span className="text-subtle">×{q.count}</span>}
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <div className="text-xs text-muted">{r.engine === "perplexity" ? "Perplexity always searches but doesn't report its searches." : "No web searches reported."}</div>
              )}
            </div>
          </Card>
        ))}
      </div>

      {history.length > 1 && (
        <Card className="p-0">
          <div className="p-5 pb-3">
            <CardHeader title="Visibility by scan" description="Share of each engine's answers that mention you, over the last scans." />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-y border-border bg-surface-2 text-left text-xs text-muted">
                <tr>
                  <th className="px-5 py-2 font-medium">Scan</th>
                  {engines.map((e) => (
                    <th key={e} className="px-3 py-2 font-medium">
                      <EngineName engine={e} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {[...history].reverse().map((h) => (
                  <tr key={h.scanId}>
                    <td className="whitespace-nowrap px-5 py-2">
                      {scanDate(h.createdAt)} {h.simulated && <span className="text-xs text-subtle">(simulated)</span>}
                    </td>
                    {engines.map((e) => (
                      <td key={e} className="w-40 px-3 py-2">
                        {h.byEngine[e] === undefined ? <span className="text-subtle">–</span> : <Meter value={h.byEngine[e] ?? null} />}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
