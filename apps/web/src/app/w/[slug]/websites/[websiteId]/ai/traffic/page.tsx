import { notFound } from "next/navigation";
import { MousePointerClick } from "lucide-react";
import { AppError, can } from "@sge/core";
import { AI_SOURCE_HOSTS, AI_TRAFFIC_RANGES, aiTrafficReport, parseAiTrafficRange, type TrafficSums } from "@sge/geo";
import { TimeSeriesChart } from "@/components/charts";
import { BarList } from "@/components/data-ui";
import { Card, CardHeader, Change, EmptyState, fmtCompact, fmtDate, fmtInt, fmtPct, Kpi, LinkButton, Segmented } from "@/components/ui";
import { db } from "@/lib/db";
import { lockedSection } from "@/lib/plan";
import { currentActor, requireWorkspace } from "@/lib/session";
import { Note } from "../technical-ui";
import { ReportHeader } from "../ui";

const conv = (x: TrafficSums) => (x.sessions ? x.keyEvents / x.sessions : 0);
const engaged = (x: TrafficSums) => (x.sessions ? x.engagedSessions / x.sessions : 0);

export default async function AiTrafficPage({ params, searchParams }: PageProps<"/w/[slug]/websites/[websiteId]/ai/traffic">) {
  const { slug, websiteId } = await params;
  const locked = await lockedSection(slug, "ai");
  if (locked) return locked;
  const sp = await searchParams;
  const range = parseAiTrafficRange(sp.range);
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  const t = await aiTrafficReport(db(), actor, access, websiteId, range).catch((e) => {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  });
  const site = `/w/${slug}/websites/${websiteId}`;
  const path = `${site}/ai/traffic`;
  const header = (
    <ReportHeader title="AI traffic" description="Visits that arrive from AI assistants such as ChatGPT, Perplexity, Claude, Gemini and Copilot, from your Google Analytics 4 data.">
      {t.hasData && (
        <Segmented label="Date range" current={range} items={Object.entries(AI_TRAFFIC_RANGES).map(([k, label]) => ({ key: k, label, href: `${path}?range=${k}` }))} />
      )}
    </ReportHeader>
  );

  if (!t.hasData)
    return (
      <div>
        {header}
        <EmptyState
          icon={<MousePointerClick className="size-5" />}
          title={t.ga4.linked ? "Importing Analytics data…" : "Connect Google Analytics 4"}
          action={can(access.role, "websites.manage") && !t.ga4.linked ? <LinkButton href={`${site}/settings#google`}>Link Analytics 4</LinkButton> : undefined}
        >
          {t.ga4.linked
            ? "Recent days arrive first, then 90 days of history. Refresh this page shortly."
            : "AI traffic uses the same GA4 data as the Traffic tab: sessions, engagement and key events, split by the AI assistant that sent the visitor."}
          {t.ga4.error && <span className="mt-2 block text-danger">{t.ga4.error}</span>}
        </EmptyState>
      </div>
    );

  const prev = t.previous;
  const share = t.all.sessions ? t.ai.sessions / t.all.sessions : 0;
  const prevShare = prev && prev.all.sessions ? prev.ai.sessions / prev.all.sessions : null;

  return (
    <div className="flex flex-col gap-6">
      {header}
      <p className="-mt-2 text-sm text-muted">
        Google Analytics 4{t.ga4.propertyName ? ` · ${t.ga4.propertyName}` : ""} · {fmtDate(t.range.start)} – {fmtDate(t.range.end)}
      </p>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="AI sessions" value={fmtCompact(t.ai.sessions)} change={<Change current={t.ai.sessions} previous={prev?.ai.sessions} />} />
        <Kpi
          label="Share of all sessions"
          value={fmtPct(share)}
          change={prevShare !== null ? <Change current={share} previous={prevShare} /> : undefined}
          foot={`${fmtCompact(t.all.sessions)} sessions in all`}
        />
        <Kpi label="Key events from AI" value={fmtCompact(t.ai.keyEvents)} change={<Change current={t.ai.keyEvents} previous={prev?.ai.keyEvents} />} foot="Conversions you marked in GA4" />
        <Kpi
          label="AI conversion rate"
          value={t.ai.sessions ? fmtPct(conv(t.ai)) : "–"}
          foot={`Key events per session. Whole site: ${t.all.sessions ? fmtPct(conv(t.all)) : "–"}`}
        />
      </div>

      {t.ai.sessions === 0 ? (
        <Card>
          <p className="py-4 text-center text-sm text-muted">
            No visits from AI assistants in this period. They show up here once people click links in AI answers, so improving how often you&apos;re cited is the
            way to grow this.
          </p>
        </Card>
      ) : (
        <>
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader title="AI sessions per day" />
              <TimeSeriesChart data={t.series.map((d) => ({ x: d.date, y: d.ai }))} label="AI sessions" />
            </Card>
            <Card>
              <CardHeader title="By assistant" />
              <BarList
                valueLabel="Sessions"
                rows={t.assistants.map((a) => ({ key: a.name, label: a.name, title: a.sources.join(", "), value: a.sessions }))}
                extra={[
                  { label: "Eng. rate", render: (k) => fmtPct(engaged(t.assistants.find((a) => a.name === k)!)) },
                  { label: "Key ev.", render: (k) => fmtCompact(t.assistants.find((a) => a.name === k)!.keyEvents) }
                ]}
              />
            </Card>
          </div>
          <Card>
            <CardHeader title="Landing pages from AI" description="Where visitors from AI answers arrive. These pages are being cited, so keep them accurate and up to date." />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted">
                    <th className="py-2 pr-3 font-medium">Page</th>
                    <th className="py-2 pr-3 font-medium">Mostly from</th>
                    <th className="py-2 pr-3 text-right font-medium">Sessions</th>
                    <th className="py-2 pr-3 text-right font-medium">Eng. rate</th>
                    <th className="py-2 text-right font-medium">Key events</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {t.landingPages.map((p) => (
                    <tr key={p.page}>
                      <td className="max-w-96 truncate py-2 pr-3" title={p.page}>
                        {p.page}
                      </td>
                      <td className="py-2 pr-3 text-muted">{p.top}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{fmtInt(p.sessions)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{fmtPct(engaged(p))}</td>
                      <td className="py-2 text-right tabular-nums">{fmtCompact(p.keyEvents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
      <Note>
        These numbers are a minimum. Many AI apps open links without passing where the visitor came from, so some of their visits show up as Direct in GA4. Sources
        counted as AI: {AI_SOURCE_HOSTS.join(", ")}, and utm_source values such as chatgpt.
      </Note>
    </div>
  );
}
