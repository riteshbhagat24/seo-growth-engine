import Link from "next/link";
import { ArrowDown, ArrowUp, ChevronsUpDown, Search } from "lucide-react";
import {
  can,
  defaultQueryDir,
  getWebsite,
  getWebsiteGoogle,
  parseQueryTable,
  parseRange,
  QUERY_PAGE_SIZES,
  RANGES,
  searchPerformance,
  type QuerySort,
  type SortDir
} from "@sge/core";
import { TimeSeriesChart } from "@/components/charts";
import { BarList } from "@/components/data-ui";
import { ActionForm, SubmitButton } from "@/components/form";
import { NavSelect } from "@/components/nav-select";
import { buttonClass, Card, CardHeader, Change, EmptyState, fmtCompact, fmtDate, fmtInt, fmtPct, fmtPos, Kpi, LinkButton, Segmented } from "@/components/ui";
import { db } from "@/lib/db";
import { lockedSection } from "@/lib/plan";
import { currentActor, requireWorkspace } from "@/lib/session";
import { trackKeywordAction } from "../keywords/actions";

const RANGE_LABELS: Record<string, string> = { "7d": "7 days", "28d": "28 days", "3m": "3 months", "6m": "6 months", "12m": "12 months", "16m": "16 months" };

/** The query table's columns, in order, with the wording of each sort direction. */
const QUERY_COLUMNS: { key: QuerySort; label: string; asc: string; desc: string; numeric: boolean }[] = [
  { key: "query", label: "Query", asc: "A to Z", desc: "Z to A", numeric: false },
  { key: "clicks", label: "Clicks", asc: "low to high", desc: "high to low", numeric: true },
  { key: "impressions", label: "Impressions", asc: "low to high", desc: "high to low", numeric: true },
  { key: "ctr", label: "CTR", asc: "low to high", desc: "high to low", numeric: true },
  { key: "position", label: "Position", asc: "best first", desc: "worst first", numeric: true }
];
const SORT_ORDER: [QuerySort, SortDir][] = [
  ["clicks", "desc"],
  ["clicks", "asc"],
  ["impressions", "desc"],
  ["impressions", "asc"],
  ["ctr", "desc"],
  ["ctr", "asc"],
  ["position", "asc"],
  ["position", "desc"],
  ["query", "asc"],
  ["query", "desc"]
];

const pagePath = (u: string) => {
  try {
    const x = new URL(u);
    return `${x.pathname}${x.search}` || "/";
  } catch {
    return u;
  }
};

export default async function SearchPage({ params, searchParams }: PageProps<"/w/[slug]/websites/[websiteId]/search">) {
  const { slug, websiteId } = await params;
  const locked = await lockedSection(slug, "search");
  if (locked) return locked;
  const sp = await searchParams;
  const range = parseRange(sp.range);
  const table = parseQueryTable({ sort: sp.qsort, dir: sp.qdir, size: sp.qsize, page: sp.qpage });
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  const { website: w } = await getWebsite(db(), actor, access, websiteId);
  const [linked, p] = await Promise.all([getWebsiteGoogle(db(), actor, access, w.id), searchPerformance(db(), actor, access, w.id, range, table)]);
  const base = `/w/${slug}/websites/${w.id}`;
  const canTrack = can(access.role, "work.run");

  /** This page with some settings changed. Defaults stay out of the address; table links land back on the table. */
  const href = (to: { range?: string; sort?: QuerySort; dir?: SortDir; size?: number; page?: number }, anchor = "#queries") => {
    const sort = to.sort ?? table.sort;
    const dir = to.dir ?? table.dir;
    const size = to.size ?? table.pageSize;
    const page = to.page ?? 1; // any other change starts again from the first page
    const q = new URLSearchParams();
    if ((to.range ?? range) !== "28d") q.set("range", to.range ?? range);
    if (sort !== "clicks") q.set("qsort", sort);
    if (dir !== defaultQueryDir(sort)) q.set("qdir", dir);
    if (size !== 10) q.set("qsize", String(size));
    if (page > 1) q.set("qpage", String(page));
    const qs = q.toString();
    return `${base}/search${qs ? `?${qs}` : ""}${anchor}`;
  };
  const pageCount = Math.max(1, Math.ceil(p.queryTotal / table.pageSize));
  const firstRow = (p.queryPage - 1) * table.pageSize + 1;

  if (!p.hasData)
    return (
      <EmptyState
        icon={<Search className="size-5" />}
        title={linked?.gscProperty ? "Importing Search Console data…" : "Connect Google Search Console"}
        action={
          can(access.role, "websites.manage") && !linked?.gscProperty ? (
            <LinkButton href={`${base}/settings#google`}>Link Search Console</LinkButton>
          ) : undefined
        }
      >
        {linked?.gscProperty
          ? "The last 28 days arrive first, usually within a minute or two; up to 16 months of history follows. Refresh this page shortly."
          : "See the clicks, impressions, queries and average positions Google reports for this website. Free and read-only."}
        {linked?.gscError && <span className="mt-2 block text-danger">{linked.gscError}</span>}
      </EmptyState>
    );

  const t = p.totals;
  const prev = p.previous;
  const series = (k: "clicks" | "impressions" | "ctr" | "position") => p.series.map((d) => ({ x: d.date, y: k === "position" && d.impressions === 0 ? null : d[k] }));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">
          Google Search · {fmtDate(p.range.start)} – {fmtDate(p.range.end)}
          {prev && <span className="text-subtle"> · compared with the previous {RANGE_LABELS[range]}</span>}
        </p>
        <Segmented
          label="Date range"
          current={range}
          items={(Object.keys(RANGES) as (keyof typeof RANGES)[]).map((k) => ({ key: k, label: RANGE_LABELS[k]!, href: href({ range: k }, "") }))}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Clicks" value={fmtCompact(t.clicks)} change={<Change current={t.clicks} previous={prev?.clicks} />} />
        <Kpi label="Impressions" value={fmtCompact(t.impressions)} change={<Change current={t.impressions} previous={prev?.impressions} />} />
        <Kpi label="Average CTR" value={fmtPct(t.ctr)} change={<Change current={t.ctr} previous={prev?.ctr} />} />
        <Kpi
          label="Average position"
          value={fmtPos(t.position)}
          change={prev ? <Change current={t.position} previous={prev.position} invert format="abs" /> : undefined}
          foot="Lower is better"
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Clicks" />
          <TimeSeriesChart data={series("clicks")} label="Clicks" />
        </Card>
        <Card>
          <CardHeader title="Impressions" />
          <TimeSeriesChart data={series("impressions")} label="Impressions" />
        </Card>
        <Card>
          <CardHeader title="Click-through rate" />
          <TimeSeriesChart data={series("ctr")} label="CTR" format="pct" />
        </Card>
        <Card>
          <CardHeader title="Average position" description="Top of the chart = better ranking." />
          <TimeSeriesChart data={series("position")} label="Average position" format="pos" invert area={false} zeroBased={false} />
        </Card>
      </div>

      <Card id="queries" className="scroll-mt-20 p-0 sm:p-0">
        <div className="p-5 pb-3 sm:p-6 sm:pb-3">
          <CardHeader
            title="Top queries"
            description="What people searched before seeing or clicking your site. Track a query to follow it in Keywords."
            actions={
              p.queryTotal > 0 ? (
                <>
                  <NavSelect
                    id="queries-sort"
                    label="Sort by"
                    value={`${table.sort}:${table.dir}`}
                    options={SORT_ORDER.map(([sort, dir]) => {
                      const col = QUERY_COLUMNS.find((c) => c.key === sort)!;
                      return { value: `${sort}:${dir}`, label: `${col.label}: ${col[dir]}`, href: href({ sort, dir }) };
                    })}
                  />
                  <NavSelect
                    id="queries-size"
                    label="Show"
                    value={String(table.pageSize)}
                    options={QUERY_PAGE_SIZES.map((n) => ({ value: String(n), label: `${n} rows`, href: href({ size: n }) }))}
                  />
                </>
              ) : undefined
            }
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-y border-border bg-surface-2 text-xs text-muted">
              <tr>
                {QUERY_COLUMNS.map((c) => {
                  const active = table.sort === c.key;
                  const next: SortDir = active ? (table.dir === "asc" ? "desc" : "asc") : defaultQueryDir(c.key);
                  const Icon = !active ? ChevronsUpDown : table.dir === "asc" ? ArrowUp : ArrowDown;
                  return (
                    <th
                      key={c.key}
                      scope="col"
                      aria-sort={active ? (table.dir === "asc" ? "ascending" : "descending") : undefined}
                      className={c.numeric ? "px-4 py-2.5 text-right font-medium" : "px-6 py-2.5 font-medium"}
                    >
                      <Link
                        href={href({ sort: c.key, dir: next })}
                        title={`Sort by ${c.label}: ${c[next]}`}
                        className={`inline-flex items-center gap-1 hover:text-foreground ${active ? "text-foreground" : ""}`}
                      >
                        {c.label}
                        <Icon className={`size-3.5 ${active ? "" : "opacity-50"}`} aria-hidden />
                      </Link>
                    </th>
                  );
                })}
                {canTrack && <th className="px-6 py-2.5 font-medium"><span className="sr-only">Track</span></th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {p.queries.map((q) => (
                <tr key={q.key} className="hover:bg-surface-2">
                  <td className="max-w-[360px] truncate px-6 py-2" title={q.key}>
                    {q.key}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">{fmtInt(q.clicks)}</td>
                  <td className="px-4 py-2 text-right tabular-nums text-muted">{fmtInt(q.impressions)}</td>
                  <td className="px-4 py-2 text-right tabular-nums text-muted">{fmtPct(q.ctr)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{fmtPos(q.position)}</td>
                  {canTrack && (
                    <td className="px-6 py-1.5 text-right">
                      <ActionForm compact action={trackKeywordAction.bind(null, slug, w.id, q.key)}>
                        <SubmitButton size="sm" variant="ghost" pending="…">
                          Track
                        </SubmitButton>
                      </ActionForm>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {p.queryTotal === 0 ? (
          <p className="p-6 text-sm text-subtle">No query data in this period (Google hides rare and personal queries).</p>
        ) : (
          <nav className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-6 py-3 text-sm" aria-label="Top queries pages">
            <p className="text-muted">
              Showing {fmtInt(firstRow)}–{fmtInt(firstRow + p.queries.length - 1)} of {fmtInt(p.queryTotal)} {p.queryTotal === 1 ? "query" : "queries"}
            </p>
            <div className="flex items-center gap-2">
              {p.queryPage > 1 ? (
                <Link href={href({ page: p.queryPage - 1 })} className={buttonClass("secondary", "h-8 px-3")}>
                  Previous
                </Link>
              ) : (
                <span aria-disabled className={buttonClass("secondary", "h-8 cursor-not-allowed px-3 opacity-50")}>
                  Previous
                </span>
              )}
              <span className="tabular-nums text-muted">
                Page {fmtInt(p.queryPage)} of {fmtInt(pageCount)}
              </span>
              {p.queryPage < pageCount ? (
                <Link href={href({ page: p.queryPage + 1 })} className={buttonClass("secondary", "h-8 px-3")}>
                  Next
                </Link>
              ) : (
                <span aria-disabled className={buttonClass("secondary", "h-8 cursor-not-allowed px-3 opacity-50")}>
                  Next
                </span>
              )}
            </div>
          </nav>
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Top pages" />
          <BarList
            valueLabel="Clicks"
            rows={p.pages.slice(0, 15).map((x) => ({ key: x.key, label: pagePath(x.key), title: x.key, value: x.clicks }))}
            extra={[{ label: "Impr.", render: (k) => fmtCompact(p.pages.find((x) => x.key === k)?.impressions ?? 0) }]}
          />
        </Card>
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader title="Devices" />
            <BarList
              valueLabel="Clicks"
              rows={p.devices.map((d) => ({ key: d.key, label: <span className="capitalize">{d.key}</span>, value: d.clicks }))}
              extra={[{ label: "CTR", render: (k) => fmtPct(p.devices.find((d) => d.key === k)?.ctr ?? 0) }]}
            />
          </Card>
          <Card>
            <CardHeader title="Countries" />
            <BarList
              valueLabel="Clicks"
              rows={p.countries.map((c) => ({ key: c.key, label: c.key.toUpperCase(), value: c.clicks }))}
              extra={[{ label: "Impr.", render: (k) => fmtCompact(p.countries.find((c) => c.key === k)?.impressions ?? 0) }]}
            />
          </Card>
        </div>
      </div>
      <p className="text-xs text-subtle">
        Source: Google Search Console (final data, ~3 days delay). Totals include anonymised queries, which the query table can&apos;t list; the page table shows the top rows only.
      </p>
    </div>
  );
}
