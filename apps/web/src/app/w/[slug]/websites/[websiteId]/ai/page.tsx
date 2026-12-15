import Link from "next/link";
import { can } from "@sge/core";
import { brandOf, enginesIn, geoHistory, geoHome, geoScanReport, otherBrands, subset, summarize, topDomains } from "@sge/geo";
import { TimeSeriesChart } from "@/components/charts";
import { Step } from "@/components/data-ui";
import { ActionForm, SubmitButton } from "@/components/form";
import { Alert, Badge, Card, CardHeader, Kpi, LinkButton } from "@/components/ui";
import { db } from "@/lib/db";
import { lockedSection } from "@/lib/plan";
import { currentActor, requireWorkspace } from "@/lib/session";
import { startScanAction } from "./actions";
import { EngineName, isoDay, Meter, NoScanYet, pct, PointsChange, rank, RankChange, ReportHeader, ScanPicker, scanDate, SimulatedBadge } from "./ui";

export const maxDuration = 60;

export default async function AiOverviewPage({ params, searchParams }: PageProps<"/w/[slug]/websites/[websiteId]/ai">) {
  const { slug, websiteId } = await params;
  const locked = await lockedSection(slug, "ai");
  if (locked) return locked;
  const scanParam = (await searchParams).scan;
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  const [home, report, history] = await Promise.all([
    geoHome(db(), actor, access, websiteId),
    geoScanReport(db(), actor, access, websiteId, typeof scanParam === "string" ? scanParam : null),
    geoHistory(db(), actor, access, websiteId)
  ]);
  const base = `/w/${slug}/websites/${websiteId}/ai`;
  const canRun = can(access.role, "work.run");

  if (!home.settings) return <NoScanYet base={base} hasSettings={false} />;

  const runningNote = home.running && (
    <Alert tone="info">
      A scan is running: {home.running.done_jobs + home.running.failed_jobs} of {home.running.total_jobs} answers in.{" "}
      <Link href={`${base}/scans`} className="underline">
        Follow it on Scans
      </Link>
      .
    </Alert>
  );

  if (!report) {
    const keys = home.settings.mode === "simulated" || home.engines.some((e) => e.chosen && e.connected);
    return (
      <div className="flex flex-col gap-4">
        {runningNote}
        <Card>
          <CardHeader title="Get your first AI visibility numbers" description="A few steps, then we ask the engines and score every answer." />
          <ol className="mt-2 divide-y divide-border">
            <Step done title="Set the brand and engines" />
            <Step done={home.prompts > 0} title="Add the questions buyers ask" action={<LinkButton href={`${base}/prompts`} variant="secondary">Add prompts</LinkButton>}>
              Questions like &ldquo;best digital agency in Dubai&rdquo;. Start with 5–15.
            </Step>
            <Step done={home.competitors > 0} title="Add competitors (optional)" action={<LinkButton href={`${base}/competitors`} variant="secondary">Add competitors</LinkButton>}>
              To compare share of voice.
            </Step>
            <Step done={keys} title="Add engine API keys" action={<LinkButton href={`/w/${slug}/settings/integrations`} variant="secondary">Add keys</LinkButton>}>
              Or switch to simulated mode in Settings to try it for free.
            </Step>
            <Step
              done={Boolean(home.running)}
              title="Run a scan"
              action={
                canRun && home.next && !home.running ? (
                  <ActionForm action={startScanAction.bind(null, slug, websiteId)}>
                    <SubmitButton pending="Starting…">Run scan</SubmitButton>
                  </ActionForm>
                ) : null
              }
            />
          </ol>
        </Card>
      </div>
    );
  }

  const { entities, data, previousData } = report;
  const now = summarize(data, entities);
  const prev = previousData ? summarize(previousData, entities) : null;
  const brand = brandOf(now);
  const before = prev ? brandOf(prev) : null;
  const engines = enginesIn(data);
  const byEngine = engines.map((e) => ({ engine: e, b: brandOf(summarize(subset(data, (r) => r.engine === e), entities)) }));
  const leaderboard = [...now.entities].sort((a, b) => (b.visibility ?? 0) - (a.visibility ?? 0) || (a.avgRank ?? 99) - (b.avgRank ?? 99));
  const domains = topDomains(data, 8);
  const others = otherBrands(data, 10);
  const nameOf = (key: string | null) => (key ? entities.find((e) => e.key === key)?.name : null);

  return (
    <div className="flex flex-col gap-6">
      {runningNote}
      <ReportHeader
        title={`Scan of ${scanDate(report.current.created_at)}`}
        description={`${now.n} answers from ${engines.length} engine${engines.length === 1 ? "" : "s"}${report.previous ? `, compared with the scan of ${scanDate(report.previous.created_at)}` : ""}.`}
      >
        <SimulatedBadge show={report.current.simulated} />
        <ScanPicker scans={report.scans} current={report.current.id} path={base} />
        <a className="text-sm text-brand hover:underline" href={`/api/w/${slug}/websites/${websiteId}/geo/scans/${report.current.id}/csv`}>
          Download CSV
        </a>
      </ReportHeader>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Kpi label="Visibility" value={pct(brand.visibility)} change={<PointsChange current={brand.visibility} previous={before?.visibility} />} foot="Answers that mention you" />
        <Kpi label="Share of voice" value={pct(brand.shareOfVoice)} change={<PointsChange current={brand.shareOfVoice} previous={before?.shareOfVoice} />} foot="Your share of tracked mentions" />
        <Kpi label="Average rank" value={rank(brand.avgRank)} change={<RankChange current={brand.avgRank} previous={before?.avgRank} />} foot="Position when listed" />
        <Kpi
          label="Cited"
          value={pct(brand.citationRate)}
          change={<PointsChange current={brand.citationRate} previous={before?.citationRate} />}
          foot={`Answers linking to ${home.website.domain}`}
        />
        <Kpi label="Positive tone" value={pct(brand.positiveRate)} change={<PointsChange current={brand.positiveRate} previous={before?.positiveRate} />} foot="Of the answers that mention you" />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          <CardHeader title="Visibility over time" description="Share of answers that mention the brand, per scan." />
          <div className="mt-3">
            {history.length > 1 ? (
              <TimeSeriesChart data={history.map((h) => ({ x: isoDay(h.createdAt), y: h.overall }))} label="Visibility" format="pct" height={200} />
            ) : (
              <p className="py-10 text-center text-sm text-muted">The trend appears after the second scan.</p>
            )}
          </div>
        </Card>
        <Card>
          <CardHeader title="By engine" description="Share of each engine's answers that mention you." />
          <table className="mt-3 w-full text-sm">
            <tbody className="divide-y divide-border">
              {byEngine.map(({ engine, b }) => (
                <tr key={engine}>
                  <td className="py-2 pr-3">
                    <Link href={`${base}/engines?scan=${report.current.id}`} className="hover:underline">
                      <EngineName engine={engine} />
                    </Link>
                  </td>
                  <td className="w-1/2 py-2">
                    <Meter value={b.visibility} />
                  </td>
                  <td className="py-2 pl-3 text-right text-xs text-muted">{rank(b.avgRank)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>

      <Card className="p-0">
        <div className="p-5 pb-3">
          <CardHeader title="Leaderboard" description="You and your competitors across every answer in this scan." />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-y border-border bg-surface-2 text-left text-xs text-muted">
              <tr>
                <th className="px-5 py-2 font-medium">Brand</th>
                <th className="px-3 py-2 font-medium">Visibility</th>
                <th className="px-3 py-2 text-right font-medium">Share of voice</th>
                <th className="px-3 py-2 text-right font-medium">Avg rank</th>
                <th className="px-3 py-2 text-right font-medium">Ranked #1</th>
                <th className="px-3 py-2 text-right font-medium">Cited</th>
                <th className="px-5 py-2 text-right font-medium">Positive</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {leaderboard.map((e) => (
                <tr key={e.key} className={e.type === "brand" ? "bg-brand/5" : undefined}>
                  <td className="px-5 py-2 font-medium">
                    {e.name} {e.type === "brand" && <Badge tone="brand">You</Badge>}
                  </td>
                  <td className="w-48 px-3 py-2">
                    <Meter value={e.visibility} />
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{pct(e.shareOfVoice)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{rank(e.avgRank)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{pct(e.top1Rate)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{pct(e.citationRate)}</td>
                  <td className="px-5 py-2 text-right tabular-nums">{pct(e.positiveRate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Most-cited sites" description="Sites the answers link to as sources." actions={<Link href={`${base}/citations?scan=${report.current.id}`} className="text-sm text-brand hover:underline">All citations</Link>} />
          {domains.length ? (
            <table className="mt-3 w-full text-sm">
              <tbody className="divide-y divide-border">
                {domains.map((d) => (
                  <tr key={d.domain}>
                    <td className="py-1.5 pr-2">
                      <span className="break-all">{d.domain}</span> {d.ownerKey && <Badge tone={d.ownerKey === "brand" ? "brand" : "neutral"}>{nameOf(d.ownerKey)}</Badge>}
                    </td>
                    <td className="py-1.5 text-right tabular-nums text-muted">{pct(d.share)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="mt-3 text-sm text-muted">No cited links in this scan.</p>
          )}
        </Card>
        <Card>
          <CardHeader title="Other brands AI recommends" description="Names in the answers you don't track yet." />
          {others.length ? (
            <ul className="mt-3 flex flex-wrap gap-2">
              {others.map((o) => (
                <li key={o.name}>
                  <Badge>
                    {o.name} <span className="text-subtle">· {o.answers}</span>
                  </Badge>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-muted">
              {home.scoring === "claude" ? "None found in this scan." : "Found when answers are scored by Claude (add an Anthropic key)."}
            </p>
          )}
        </Card>
      </div>
    </div>
  );
}
