import Link from "next/link";
import { ENGINES, ENGINE_IDS, geoScanReport, listAnswers, type AnswerRow, type Entity } from "@sge/geo";
import { Badge, buttonClass, Card, Select } from "@/components/ui";
import { db } from "@/lib/db";
import { lockedSection } from "@/lib/plan";
import { currentActor, requireWorkspace } from "@/lib/session";
import { EngineName, NoScanYet, ReportHeader, ScanPicker, SimulatedBadge, usd } from "../ui";

const TONE = { positive: "success", neutral: "neutral", negative: "danger" } as const;
const one = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : null);

export default async function AnswersPage({ params, searchParams }: PageProps<"/w/[slug]/websites/[websiteId]/ai/answers">) {
  const { slug, websiteId } = await params;
  const locked = await lockedSection(slug, "ai");
  if (locked) return locked;
  const sp = await searchParams;
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  const report = await geoScanReport(db(), actor, access, websiteId, one(sp.scan));
  const base = `/w/${slug}/websites/${websiteId}/ai`;
  if (!report) return <NoScanYet base={base} hasSettings />;

  const filters = {
    scanId: report.current.id,
    engine: one(sp.engine),
    promptId: one(sp.prompt),
    brand: one(sp.brand) as "yes" | "no" | null,
    sentiment: one(sp.sentiment) as "positive" | "neutral" | "negative" | null,
    status: one(sp.status) as "ok" | "error" | null,
    responseId: one(sp.answer),
    page: Number(one(sp.page) ?? 1) || 1
  };
  const result = await listAnswers(db(), actor, access, websiteId, filters);
  const prompts = [...report.prompts.values()];
  const qs = (page: number) => {
    const u = new URLSearchParams();
    u.set("scan", report.current.id);
    for (const [k, v] of Object.entries({ engine: filters.engine, prompt: filters.promptId, brand: filters.brand, sentiment: filters.sentiment, status: filters.status })) if (v) u.set(k, v);
    if (page > 1) u.set("page", String(page));
    return `?${u.toString()}`;
  };

  return (
    <div className="flex flex-col gap-5">
      <ReportHeader title="Answers" description="Every answer in the scan, with what we found in it.">
        <SimulatedBadge show={report.current.simulated} />
        <ScanPicker scans={report.scans} current={report.current.id} path={`${base}/answers`} />
      </ReportHeader>

      <form method="get" className="flex flex-wrap items-end gap-2 rounded-xl border border-border bg-surface p-3 shadow-card">
        <input type="hidden" name="scan" value={report.current.id} />
        <label className="flex flex-col gap-1 text-xs text-muted">
          Engine
          <Select name="engine" defaultValue={filters.engine ?? ""}>
            <option value="">All</option>
            {ENGINE_IDS.map((e) => (
              <option key={e} value={e}>
                {ENGINES[e].label}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex min-w-0 max-w-sm flex-col gap-1 text-xs text-muted">
          Prompt
          <Select name="prompt" defaultValue={filters.promptId ?? ""}>
            <option value="">All</option>
            {prompts.map((p) => (
              <option key={p.id} value={p.id}>
                {p.text.length > 70 ? `${p.text.slice(0, 70)}…` : p.text}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Mentions you
          <Select name="brand" defaultValue={filters.brand ?? ""}>
            <option value="">Any</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Tone about you
          <Select name="sentiment" defaultValue={filters.sentiment ?? ""}>
            <option value="">Any</option>
            <option value="positive">Positive</option>
            <option value="neutral">Neutral</option>
            <option value="negative">Negative</option>
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Status
          <Select name="status" defaultValue={filters.status ?? ""}>
            <option value="">Any</option>
            <option value="ok">Answered</option>
            <option value="error">Failed</option>
          </Select>
        </label>
        <button type="submit" className={buttonClass("secondary")}>
          Filter
        </button>
        <span className="ml-auto self-center text-xs text-muted">
          {result.total} answer{result.total === 1 ? "" : "s"}
        </span>
      </form>

      {filters.responseId && (
        <p className="text-sm text-muted">
          Showing one answer.{" "}
          <Link className="text-brand hover:underline" href={qs(1)}>
            Show all answers in this scan
          </Link>
        </p>
      )}

      {result.rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted">No answers match these filters.</p>
      ) : (
        <div className="flex flex-col gap-3">
          {result.rows.map((r) => (
            <Answer key={r.id} row={r} entities={result.entities} />
          ))}
        </div>
      )}

      {result.pages > 1 && (
        <nav className="flex items-center justify-between text-sm" aria-label="Pages">
          {result.page > 1 ? <Link className={buttonClass("secondary")} href={qs(result.page - 1)}>Previous</Link> : <span />}
          <span className="text-muted">
            Page {result.page} of {result.pages}
          </span>
          {result.page < result.pages ? <Link className={buttonClass("secondary")} href={qs(result.page + 1)}>Next</Link> : <span />}
        </nav>
      )}
    </div>
  );
}

function Answer({ row: r, entities }: { row: AnswerRow; entities: Entity[] }) {
  const brand = r.mentions.find((m) => m.entity_key === "brand");
  const cited = r.citations.filter((c) => c.kind === "cited");
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs text-muted">
            <EngineName engine={r.engine} /> · run {r.run_index}
            {r.model && <> · {r.model}</>}
            {r.simulated && <> · simulated</>}
          </div>
          <div className="mt-0.5 font-medium break-words">{r.prompt}</div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {r.status === "error" ? (
            <Badge tone="danger">Failed</Badge>
          ) : brand?.mentioned ? (
            <>
              <Badge tone="success">Mentions you{brand.rank ? ` · #${brand.rank}` : ""}</Badge>
              {brand.sentiment && <Badge tone={TONE[brand.sentiment as keyof typeof TONE] ?? "neutral"}>{brand.sentiment}</Badge>}
            </>
          ) : (
            <Badge>Doesn&apos;t mention you</Badge>
          )}
        </div>
      </div>
      {r.status === "error" ? (
        <p className="mt-2 text-sm text-danger">{r.error}</p>
      ) : (
        <>
          {brand?.evidence && <blockquote className="mt-2 border-l-2 border-brand pl-3 text-sm text-muted">&ldquo;{brand.evidence}&rdquo;</blockquote>}
          <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
            {entities
              .filter((e) => e.type === "competitor")
              .map((e) => {
                const m = r.mentions.find((x) => x.entity_key === e.key);
                return m?.mentioned ? (
                  <Badge key={e.key}>
                    {e.name}
                    {m.rank ? ` #${m.rank}` : ""}
                  </Badge>
                ) : null;
              })}
          </div>
          <details className="mt-2 text-sm">
            <summary className="cursor-pointer text-brand">
              Full answer{cited.length ? ` and ${cited.length} cited link${cited.length === 1 ? "" : "s"}` : ""}
            </summary>
            <div className="mt-2 max-h-[28rem] overflow-auto whitespace-pre-wrap rounded-lg bg-surface-2 p-3 text-sm">{r.answer}</div>
            {cited.length > 0 && (
              <ul className="mt-2 flex flex-col gap-0.5 text-xs">
                {cited.map((c) => (
                  <li key={c.url}>
                    <a href={c.url} target="_blank" rel="noreferrer noopener nofollow" className="break-all text-brand hover:underline">
                      {c.domain}
                    </a>{" "}
                    <span className="text-muted">{c.title}</span>
                  </li>
                ))}
              </ul>
            )}
            {r.search_queries.length > 0 && <p className="mt-2 text-xs text-muted">Searched: {r.search_queries.map((q) => `“${q}”`).join(", ")}</p>}
            <p className="mt-1 text-xs text-subtle">
              Scored by {r.analyzer === "claude" ? "Claude Haiku" : "word rules"} · {usd(r.cost_usd)}
              {r.latency_ms ? ` · ${(r.latency_ms / 1000).toFixed(1)} s` : ""}
            </p>
          </details>
        </>
      )}
    </Card>
  );
}
