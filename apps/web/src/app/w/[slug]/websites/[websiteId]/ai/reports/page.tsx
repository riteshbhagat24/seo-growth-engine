import Link from "next/link";
import { buildReport, geoScanReport, type PromptChange } from "@sge/geo";
import { Alert, Badge, Card, CardHeader, Kpi } from "@/components/ui";
import { db } from "@/lib/db";
import { lockedSection } from "@/lib/plan";
import { currentActor, requireWorkspace } from "@/lib/session";
import { EngineName, NoScanYet, pct, PointsChange, rank, RankChange, ReportHeader, ScanPicker, scanDate } from "../ui";
import { PrintButton } from "./print-button";

const stepHref = (base: string, link: string | null) => (link ? `${base}/${link}` : null);

export default async function ReportsPage({ params, searchParams }: PageProps<"/w/[slug]/websites/[websiteId]/ai/reports">) {
  const { slug, websiteId } = await params;
  const locked = await lockedSection(slug, "ai");
  if (locked) return locked;
  const scanParam = (await searchParams).scan;
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  const report = await geoScanReport(db(), actor, access, websiteId, typeof scanParam === "string" ? scanParam : null);
  const base = `/w/${slug}/websites/${websiteId}/ai`;
  if (!report) return <NoScanYet base={base} hasSettings />;

  const r = buildReport({
    website: report.website,
    settings: report.settings,
    entities: report.entities,
    data: report.data,
    previousData: report.previousData,
    prompts: report.prompts,
    activePrompts: [...report.prompts.values()].filter((p) => p.active).length
  });
  const { brand, brandBefore: before } = r;
  const nameOf = (key: string | null) => (key ? report.entities.find((e) => e.key === key)?.name : null);

  return (
    <div className="flex flex-col gap-6">
      <div className="print:hidden">
        <ReportHeader title="Report" description="One scan compared with the previous one, with next steps. Print it or save it as a PDF to share.">
          <ScanPicker scans={report.scans} current={report.current.id} path={`${base}/reports`} />
          <PrintButton />
        </ReportHeader>
      </div>

      <article className="flex flex-col gap-6">
        <header className="print-avoid-break">
          <p className="text-xs font-medium tracking-wider text-muted uppercase">AI visibility report</p>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight">{report.settings.brand_name}</h2>
          <p className="mt-1 text-sm text-muted">
            {report.website.domain} · Scan of {scanDate(report.current.created_at)} (IST)
            {report.previous ? `, compared with ${scanDate(report.previous.created_at)}` : " · no earlier scan to compare with"} · {r.engines.length} engine
            {r.engines.length === 1 ? "" : "s"}, {report.data.responses.length} answers
          </p>
          {report.current.simulated && (
            <div className="mt-3">
              <Alert tone="warning">Simulated data: these answers were made up to show how tracking works. They are not real AI answers.</Alert>
            </div>
          )}
        </header>

        <Card className="print-avoid-break">
          <CardHeader title="Summary" />
          <p className="mt-2 max-w-4xl leading-relaxed">{r.summary.join(" ")}</p>
        </Card>

        <section className="grid grid-cols-2 gap-3 md:grid-cols-5 print-avoid-break" aria-label="Key numbers">
          <Kpi label="Visibility" value={pct(brand.visibility)} change={<PointsChange current={brand.visibility} previous={before?.visibility} />} foot="Answers that mention you" />
          <Kpi label="Share of voice" value={pct(brand.shareOfVoice)} change={<PointsChange current={brand.shareOfVoice} previous={before?.shareOfVoice} />} foot="Of tracked mentions" />
          <Kpi label="Average rank" value={rank(brand.avgRank)} change={<RankChange current={brand.avgRank} previous={before?.avgRank} />} foot="When listed" />
          <Kpi label="Cited" value={pct(brand.citationRate)} change={<PointsChange current={brand.citationRate} previous={before?.citationRate} />} foot="Answers linking to you" />
          <Kpi label="Positive tone" value={pct(brand.positiveRate)} change={<PointsChange current={brand.positiveRate} previous={before?.positiveRate} />} foot="Of answers that mention you" />
        </section>

        <Card className="p-0 print-avoid-break">
          <div className="p-5 pb-3">
            <CardHeader title="By engine" />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-y border-border bg-surface-2 text-left text-xs text-muted">
                <tr>
                  <th className="px-5 py-2 font-medium">Engine</th>
                  <th className="px-3 py-2 text-right font-medium">Answers</th>
                  <th className="px-3 py-2 text-right font-medium">Visibility</th>
                  <th className="px-3 py-2 font-medium">Change</th>
                  <th className="px-3 py-2 text-right font-medium">Avg rank</th>
                  <th className="px-3 py-2 text-right font-medium">Cited</th>
                  <th className="px-5 py-2 font-medium">Mentioned most</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {r.engines.map((e) => (
                  <tr key={e.engine}>
                    <td className="px-5 py-2">
                      <EngineName engine={e.engine} />
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{e.answers}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{pct(e.visibility)}</td>
                    <td className="px-3 py-2">
                      <PointsChange current={e.visibility} previous={e.previous} />
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{rank(e.avgRank)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{pct(e.cited)}</td>
                    <td className="px-5 py-2">{e.leader ?? "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        {r.competitors.length > 0 && (
          <Card className="p-0 print-avoid-break">
            <div className="p-5 pb-3">
              <CardHeader title="Against competitors" />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-y border-border bg-surface-2 text-left text-xs text-muted">
                  <tr>
                    <th className="px-5 py-2 font-medium">Brand</th>
                    <th className="px-3 py-2 text-right font-medium">Visibility</th>
                    <th className="px-3 py-2 font-medium">Change</th>
                    <th className="px-3 py-2 text-right font-medium">Share of voice</th>
                    <th className="px-3 py-2 text-right font-medium">Avg rank</th>
                    <th className="px-5 py-2 text-right font-medium">Ranked #1</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {[{ now: brand, before }, ...r.competitors].map(({ now: e, before: b }) => (
                    <tr key={e.key} className={e.type === "brand" ? "bg-brand/5" : undefined}>
                      <td className="px-5 py-2 font-medium">
                        {e.name} {e.type === "brand" && <Badge tone="brand">You</Badge>}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{pct(e.visibility)}</td>
                      <td className="px-3 py-2">
                        <PointsChange current={e.visibility} previous={b?.visibility} />
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{pct(e.shareOfVoice)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{rank(e.avgRank)}</td>
                      <td className="px-5 py-2 text-right tabular-nums">{pct(e.top1Rate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {report.previous && (
          <div className="grid gap-6 md:grid-cols-2 print:grid-cols-2">
            <PromptList title="Biggest gains" items={r.gains} empty="No prompt mentions you more often than last time." />
            <PromptList title="Biggest drops" items={r.drops} empty="No prompt mentions you less often than last time." />
            {r.partial && <p className="text-xs text-muted md:col-span-2">Compared on the prompts and engines both scans asked.</p>}
          </div>
        )}

        <Card className="print-avoid-break">
          <CardHeader title="Most-cited sites" description="Share of answers that link to each site." />
          {r.sites.length === 0 ? (
            <p className="mt-3 text-sm text-muted">No cited links in this scan.</p>
          ) : (
            <ul className="mt-3 divide-y divide-border text-sm">
              {r.sites.map((s) => (
                <li key={s.domain} className="flex items-center justify-between gap-3 py-1.5">
                  <span className="min-w-0 break-all">
                    {s.domain} {s.ownerKey && <Badge tone={s.ownerKey === "brand" ? "brand" : "neutral"}>{nameOf(s.ownerKey) ?? "Tracked"}</Badge>}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted">{pct(s.share)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="print-avoid-break">
          <CardHeader title="Next steps" description="Chosen from this scan's numbers, most important first." />
          <ol className="mt-3 flex flex-col gap-3">
            {r.steps.map((s, i) => {
              const href = stepHref(base, s.link);
              return (
                <li key={s.title} className="flex gap-3">
                  <span className="grid size-6 shrink-0 place-items-center rounded-full bg-brand/10 text-xs font-semibold text-brand">{i + 1}</span>
                  <div className="min-w-0">
                    <p className="font-medium">
                      {href ? (
                        <Link href={href} className="hover:underline">
                          {s.title}
                        </Link>
                      ) : (
                        s.title
                      )}
                    </p>
                    <p className="text-sm text-muted">{s.detail}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        </Card>
      </article>
    </div>
  );
}

function PromptList({ title, items, empty }: { title: string; items: PromptChange[]; empty: string }) {
  return (
    <Card className="print-avoid-break">
      <CardHeader title={title} />
      {items.length === 0 ? (
        <p className="mt-3 text-sm text-muted">{empty}</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-2 text-sm">
          {items.map((p) => (
            <li key={p.promptId} className="flex items-start justify-between gap-3">
              <span className="min-w-0 break-words">{p.text}</span>
              <span className="shrink-0 text-right tabular-nums">
                {pct(p.before)} → {pct(p.now)}{" "}
                <PointsChange current={p.now} previous={p.before} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
