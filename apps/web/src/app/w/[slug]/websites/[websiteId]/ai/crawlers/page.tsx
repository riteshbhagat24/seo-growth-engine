import Link from "next/link";
import { notFound } from "next/navigation";
import { AppError, can, isUuidLike } from "@sge/core";
import { botById, crawlerReport, type BotStats, type CrawlerSummary } from "@sge/geo";
import { PURPOSE_LABEL, type BotVerdict } from "@sge/seo-rules";
import { TimeSeriesChart } from "@/components/charts";
import { BarList } from "@/components/data-ui";
import { ActionForm, SubmitButton } from "@/components/form";
import { Alert, Badge, Card, CardHeader, fmtCompact, fmtDate, fmtInt, fmtPct, Kpi } from "@/components/ui";
import { db } from "@/lib/db";
import { lockedSection } from "@/lib/plan";
import { currentActor, requireWorkspace } from "@/lib/session";
import { AccessBadge, Note } from "../technical-ui";
import { deleteCrawlerLogAction } from "../technical-actions";
import { ReportHeader, scanDate, SimulatedBadge } from "../ui";
import { LogUpload } from "./upload";

const FORMAT_LABEL: Record<CrawlerSummary["format"], string> = {
  combined: "Combined log format",
  common: "Common log format",
  json: "JSON lines",
  w3c: "IIS W3C",
  mixed: "Mixed formats",
  unknown: "Unknown format"
};

const errors = (s: BotStats["status"]) => s["4xx"] + s["5xx"];
const days = (a: string | null, b: string | null) => (a && b ? (a === b ? fmtDate(a) : `${fmtDate(a)} – ${fmtDate(b)}`) : "dates not found");

export default async function CrawlersPage({ params, searchParams }: PageProps<"/w/[slug]/websites/[websiteId]/ai/crawlers">) {
  const { slug, websiteId } = await params;
  const locked = await lockedSection(slug, "ai");
  if (locked) return locked;
  const sp = await searchParams;
  const logParam = typeof sp.log === "string" && isUuidLike(sp.log) ? sp.log : null;
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  const r = await crawlerReport(db(), actor, access, websiteId, logParam).catch((e) => {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  });
  const site = `/w/${slug}/websites/${websiteId}`;
  const path = `${site}/ai/crawlers`;
  const canRun = can(access.role, "work.run");
  const u = r.upload;
  const s = u?.summary;

  return (
    <div className="flex flex-col gap-6">
      <ReportHeader
        title="AI crawlers"
        description="Which AI bots fetch your pages, how often, and what they get back. Upload a server access log to see it: hosting control panels, Cloudflare and most servers can export one."
      >
        {u && <SimulatedBadge show={u.simulated} />}
      </ReportHeader>

      {canRun && (
        <Card>
          <CardHeader title="Add a log" />
          <LogUpload slug={slug} websiteId={websiteId} />
        </Card>
      )}

      {r.uploads.length > 0 && (
        <Card>
          <CardHeader title="Logs" description={`${r.uploads.length} of 50 per website. Each keeps only the totals.`} />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted">
                  <th className="py-2 pr-3 font-medium">Log</th>
                  <th className="py-2 pr-3 font-medium">Dates</th>
                  <th className="py-2 pr-3 text-right font-medium">Requests</th>
                  <th className="py-2 pr-3 text-right font-medium">AI bots</th>
                  <th className="py-2 pr-3 font-medium">Added</th>
                  {canRun && (
                    <th className="py-2 font-medium">
                      <span className="sr-only">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {r.uploads.map((x) => (
                  <tr key={x.id} aria-current={x.id === u?.id ? "true" : undefined} className="aria-[current=true]:bg-surface-2/60">
                    <td className="max-w-64 py-2 pr-3">
                      <Link href={`${path}?log=${x.id}`} className="block truncate font-medium text-brand hover:underline" title={x.name}>
                        {x.name}
                      </Link>
                      {x.simulated && <span className="text-xs text-warning">Made-up data</span>}
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap text-muted">{days(x.firstDay, x.lastDay)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{fmtInt(x.requests)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{fmtInt(x.aiRequests)}</td>
                    <td className="py-2 pr-3 whitespace-nowrap text-muted">{scanDate(x.createdAt)}</td>
                    {canRun && (
                      <td className="py-2 text-right">
                        <ActionForm action={deleteCrawlerLogAction.bind(null, slug, websiteId, x.id)} confirm={`Delete the totals for “${x.name}”?`}>
                          <SubmitButton variant="ghost" size="sm" pending="Deleting…">
                            Delete
                          </SubmitButton>
                        </ActionForm>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {u && s ? (
        <Report s={s} name={u.name} robots={r.robots} site={site} />
      ) : (
        <Card>
          <p className="py-6 text-center text-sm text-muted">
            No logs yet. {canRun ? "Choose a log file above, or try the sample to see what the report looks like." : "Ask a teammate who can run work to add one."}
          </p>
        </Card>
      )}
    </div>
  );
}

function Report({ s, name, robots, site }: { s: CrawlerSummary; name: string; robots: { auditId: string; at: Date; bots: Record<string, BotVerdict> } | null; site: string }) {
  const aiBots = s.bots.filter((b) => botById(b.id)?.logs === "ai");
  const searchBots = s.bots.filter((b) => botById(b.id)?.logs === "search");
  const aiErrors = s.status["4xx"] + s.status["5xx"];
  const byCompany = new Map<string, number>();
  for (const b of aiBots) {
    const c = botById(b.id)!.company;
    byCompany.set(c, (byCompany.get(c) ?? 0) + b.requests);
  }
  const blockedButCrawling = aiBots.filter((b) => robots?.bots[b.id]?.allowed === false);

  return (
    <>
      <p className="-mb-2 text-sm text-muted">
        <span className="font-medium text-foreground">{name}</span> · {days(s.firstDay, s.lastDay)} · {FORMAT_LABEL[s.format]} · {fmtInt(s.lines)} lines
        {s.skipped > 0 && ` (${fmtInt(s.skipped)} skipped)`}
      </p>
      {s.truncated && <Alert>This log has very many distinct pages, so the page lists below are partial. The request counts are complete.</Alert>}
      {blockedButCrawling.length > 0 && (
        <Alert tone="warning">
          {blockedButCrawling.map((b) => botById(b.id)!.name).join(", ")} {blockedButCrawling.length === 1 ? "is" : "are"} blocked from the homepage in robots.txt but still made
          requests. This can be a cached robots.txt, rules that allow other pages, or another bot using the same name. Check{" "}
          <Link className="underline" href={`${site}/ai/readiness?audit=${robots!.auditId}`}>
            AI readiness
          </Link>
          .
        </Alert>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="AI bot requests" value={fmtCompact(s.aiRequests)} foot={`${aiBots.length} AI ${aiBots.length === 1 ? "bot" : "bots"} seen`} />
        <Kpi label="Share of all requests" value={s.requests ? fmtPct(s.aiRequests / s.requests) : "–"} foot={`${fmtCompact(s.requests)} requests in all`} />
        <Kpi
          label="AI bot errors"
          value={s.aiRequests ? fmtPct(aiErrors / s.aiRequests) : "–"}
          foot={aiErrors ? `${fmtInt(aiErrors)} got a 4xx or 5xx` : "No error responses"}
        />
        <Kpi label="Google and Bing bots" value={fmtCompact(s.searchRequests)} foot="Search engine crawlers, for comparison" />
      </div>

      {s.aiRequests === 0 ? (
        <Card>
          <p className="py-4 text-center text-sm text-muted">
            No AI bots in this log. If robots.txt or a firewall blocks them, they won&apos;t appear. Check{" "}
            <Link className="text-brand underline" href={`${site}/ai/readiness`}>
              AI readiness
            </Link>
            .
          </p>
        </Card>
      ) : (
        <>
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader title="AI bot requests per day" />
              {s.daily.length > 1 ? (
                <TimeSeriesChart data={s.daily.map((d) => ({ x: d.date, y: Object.values(d.counts).reduce((a, b) => a + b, 0) }))} label="AI bot requests" />
              ) : (
                <p className="py-6 text-center text-sm text-subtle">The log covers a single day.</p>
              )}
            </Card>
            <Card>
              <CardHeader title="By company" />
              <BarList valueLabel="Requests" rows={[...byCompany].sort((a, b) => b[1] - a[1]).map(([c, n]) => ({ key: c, label: c, value: n }))} />
            </Card>
          </div>

          <Card>
            <CardHeader title="AI bots" description="Open a bot to see the pages it fetched most." />
            <BotList bots={aiBots} robots={robots?.bots ?? null} />
          </Card>

          {s.errorPages.length > 0 && (
            <Card>
              <CardHeader title="Pages AI bots couldn't get" description="Fix or redirect these so assistants can read and cite them." />
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted">
                      <th className="py-2 pr-3 font-medium">Page</th>
                      <th className="py-2 pr-3 font-medium">Status</th>
                      <th className="py-2 pr-3 font-medium">Bots</th>
                      <th className="py-2 text-right font-medium">Requests</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {s.errorPages.map((e) => (
                      <tr key={`${e.status} ${e.path}`}>
                        <td className="max-w-96 truncate py-2 pr-3 font-mono text-xs" title={e.path}>
                          {e.path}
                        </td>
                        <td className="py-2 pr-3">
                          <Badge tone={e.status >= 500 ? "danger" : "warning"}>{e.status}</Badge>
                        </td>
                        <td className="py-2 pr-3 text-muted">{e.bots.join(", ")}</td>
                        <td className="py-2 text-right tabular-nums">{fmtInt(e.n)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      )}

      {searchBots.length > 0 && (
        <Card>
          <CardHeader title="Search engine bots" description="Googlebot and Bingbot also feed Google's AI Overviews, Gemini and Copilot." />
          <BotList bots={searchBots} robots={robots?.bots ?? null} />
        </Card>
      )}

      <Note>
        Bots are matched by the user agent they send, which anyone can fake. Before blocking or allowing a bot because of these numbers, check its IP ranges against
        the list its company publishes. {robots ? `robots.txt verdicts are from the site audit of ${scanDate(robots.at)}.` : "Run a site audit to see robots.txt verdicts here."}
      </Note>
    </>
  );
}

function BotList({ bots, robots }: { bots: BotStats[]; robots: Record<string, BotVerdict> | null }) {
  return (
    <ul className="divide-y divide-border">
      {bots.map((b) => {
        const bot = botById(b.id)!;
        const v = robots?.[b.id];
        const err = errors(b.status);
        return (
          <li key={b.id} className="py-2.5">
            <details className="group">
              <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-1">
                <span className="min-w-40 flex-1">
                  <span className="font-medium">{bot.name}</span>
                  <span className="block text-xs text-subtle">
                    {bot.company} · {PURPOSE_LABEL[bot.purpose]}
                  </span>
                </span>
                <span className="w-28 text-xs text-muted">{b.lastDay ? `Last seen ${fmtDate(b.lastDay)}` : ""}</span>
                <span className="w-24 text-xs">
                  {err ? <span className="text-danger">{fmtInt(err)} {err === 1 ? "error" : "errors"}</span> : <span className="text-subtle">No errors</span>}
                </span>
                <span className="w-20">{v ? <AccessBadge allowed={v.allowed} /> : <span className="text-xs text-subtle">–</span>}</span>
                <span className="w-16 text-right font-medium tabular-nums">{fmtInt(b.requests)}</span>
                <span className="text-xs text-subtle transition group-open:rotate-180" aria-hidden>
                  ▾
                </span>
              </summary>
              <div className="mt-3 grid gap-4 pl-1 md:grid-cols-2">
                <div>
                  <p className="mb-1 text-xs font-medium text-muted">Top pages</p>
                  <BarList valueLabel="Requests" rows={b.topPaths.map((p) => ({ key: p.path, label: <span className="font-mono text-xs">{p.path}</span>, title: p.path, value: p.n }))} />
                </div>
                <div>
                  <p className="mb-1 text-xs font-medium text-muted">Responses</p>
                  <dl className="grid grid-cols-4 gap-2 text-sm">
                    {(["2xx", "3xx", "4xx", "5xx"] as const).map((k) => (
                      <div key={k} className="rounded-md bg-surface-2 px-2 py-1.5">
                        <dt className="text-xs text-muted">{k}</dt>
                        <dd className="font-medium tabular-nums">{fmtInt(b.status[k])}</dd>
                      </div>
                    ))}
                  </dl>
                  {b.errorPaths.length > 0 && (
                    <ul className="mt-2 flex flex-col gap-0.5 text-xs">
                      {b.errorPaths.slice(0, 5).map((e) => (
                        <li key={`${e.status} ${e.path}`} className="flex gap-2">
                          <span className={e.status >= 500 ? "text-danger" : "text-warning"}>{e.status}</span>
                          <span className="truncate font-mono" title={e.path}>
                            {e.path}
                          </span>
                          <span className="ml-auto text-subtle tabular-nums">{fmtInt(e.n)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </details>
          </li>
        );
      })}
    </ul>
  );
}
