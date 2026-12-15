import Link from "next/link";
import { BadgeCheck } from "lucide-react";
import { can } from "@sge/core";
import { ENGINES, FACT_CATEGORIES, factsReport, MAX_FACTS, MAX_KEYWORDS, type EngineId, type Fact, type FactCoverage, type Tone } from "@sge/geo";
import { ActionForm, SubmitButton } from "@/components/form";
import { Badge, Card, CardHeader, EmptyState, Field, Input, Kpi, Segmented, Textarea } from "@/components/ui";
import { db } from "@/lib/db";
import { lockedSection } from "@/lib/plan";
import { currentActor, requireWorkspace } from "@/lib/session";
import { ClaudeBox } from "../assist-ui";
import { createFactAction, deleteFactAction, runFactCheckAction, updateFactAction } from "../content-actions";
import { EngineName, Meter, NoScanYet, pct, ReportHeader, ScanPicker, scanDate, SimulatedBadge, usd } from "../ui";

const one = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : null);
const TONE: Record<Tone, { label: string; tone: "success" | "neutral" | "danger" }> = {
  positive: { label: "Positive", tone: "success" },
  neutral: { label: "Neutral", tone: "neutral" },
  negative: { label: "Negative", tone: "danger" }
};

export default async function FactsPage({ params, searchParams }: PageProps<"/w/[slug]/websites/[websiteId]/ai/facts">) {
  const { slug, websiteId } = await params;
  const locked = await lockedSection(slug, "ai");
  if (locked) return locked;
  const sp = await searchParams;
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  const report = await factsReport(db(), actor, access, websiteId, { scanId: one(sp.scan), engine: one(sp.engine) });
  const base = `/w/${slug}/websites/${websiteId}/ai`;
  if (!report.hasSettings) return <NoScanYet base={base} hasSettings={false} />;
  const canRun = can(access.role, "work.run");
  const scan = report.scan;
  const coverage = new Map(report.coverage.map((c) => [c.factId, c]));
  const answerHref = (responseId: string) => `${base}/answers?scan=${scan?.id ?? ""}&answer=${responseId}`;
  const checkAnswerHref = (responseId: string) => `${base}/answers?scan=${report.lastCheck?.scan_id ?? ""}&answer=${responseId}`;
  const scanQs = scan ? `?scan=${scan.id}` : "?";
  const categories = [...new Set(report.facts.map((f) => f.category))];
  const covered = report.coverage.filter((c) => c.status === "covered").length;
  const gaps = report.coverage.filter((c) => c.status === "gap").length;
  const allEngines = scan ? (report.scans.find((s) => s.id === scan.id)?.engines ?? []) : [];

  return (
    <div className="flex flex-col gap-6">
      <datalist id="fact-categories">
        {FACT_CATEGORIES.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <ReportHeader title="Brand facts" description={`Facts you confirm about ${report.brandName}, and how often AI answers that mention you state them.`}>
        {scan && <SimulatedBadge show={scan.simulated} />}
        {scan && allEngines.length > 1 && (
          <Segmented
            label="Engine"
            current={report.engine ?? "all"}
            items={[
              { key: "all", label: "All", href: `${base}/facts${scanQs}` },
              ...allEngines.map((e) => ({ key: e, label: ENGINES[e].label, href: `${base}/facts${scanQs}&engine=${e}` }))
            ]}
          />
        )}
        {scan && <ScanPicker scans={report.scans} current={scan.id} path={`${base}/facts`} extra={report.engine ? `&engine=${report.engine}` : ""} />}
      </ReportHeader>

      {scan && report.facts.length > 0 && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Kpi label="Facts" value={report.facts.length} />
          <Kpi label="Stated in answers" value={covered} foot={`of ${report.facts.length} facts`} />
          <Kpi label="Never stated" value={gaps} foot="facts no answer mentions" />
          <Kpi label="Answers that mention you" value={scan.brandAnswers} foot={`of ${scan.answers} answers${report.engine ? ` from ${ENGINES[report.engine].label}` : ""}`} />
        </div>
      )}

      {report.facts.length === 0 ? (
        <EmptyState icon={<BadgeCheck className="size-5" />} title="No facts yet">
          Add the facts buyers should hear about {report.brandName}: services, prices, who you work with, locations and results. Then see which ones AI answers repeat.
        </EmptyState>
      ) : (
        categories.map((category) => (
          <section key={category || "none"} aria-labelledby={`cat-${category || "none"}`}>
            <h3 id={`cat-${category || "none"}`} className="mb-2 text-sm font-semibold">
              {category || "Uncategorised"}
            </h3>
            <Card className="p-0">
              <ul className="divide-y divide-border">
                {report.facts
                  .filter((f) => f.category === category)
                  .map((f) => (
                    <FactItem
                      key={f.id}
                      fact={f}
                      coverage={coverage.get(f.id) ?? null}
                      engines={scan?.engines ?? []}
                      answerHref={answerHref}
                      canRun={canRun}
                      updateAction={updateFactAction.bind(null, slug, websiteId, f.id)}
                      deleteAction={deleteFactAction.bind(null, slug, websiteId, f.id)}
                    />
                  ))}
              </ul>
            </Card>
          </section>
        ))
      )}

      {canRun && report.facts.length < MAX_FACTS && (
        <Card>
          <CardHeader title="Add a fact" description="One plain statement each, like “Paid plans start at ₹25,000 a month.” Keywords are the words that show an answer states it." />
          <FactForm action={createFactAction.bind(null, slug, websiteId)} submit="Add fact" />
        </Card>
      )}

      {report.facts.length > 0 && (
        <ClaudeBox
          title="Accuracy check"
          description="Claude compares what this scan's answers say about you with your facts, and lists statements that contradict them, like a wrong price or location."
          what="The accuracy check"
          availability={report.claude}
          action={runFactCheckAction.bind(null, slug, websiteId, scan?.id ?? null)}
          button="Check answers against facts"
          pending="Checking…"
          canRun={canRun && !!scan}
        >
          {report.lastCheck && (
            <div className="mt-4 border-t border-border pt-4">
              <p className="text-xs text-muted">
                Last check {scanDate(report.lastCheck.created_at)}: {report.lastCheck.statements} statements, {usd(report.lastCheck.cost_usd)}.
              </p>
              {report.lastCheck.findings.length === 0 ? (
                <p className="mt-2 text-sm text-success">Nothing in those answers contradicts your facts.</p>
              ) : (
                <ul className="mt-2 flex flex-col gap-3">
                  {report.lastCheck.findings.map((x, i) => (
                    <li key={i} className="rounded-lg border border-danger/25 bg-danger/5 p-3 text-sm">
                      <p>
                        <span className="font-medium">“{x.statement}”</span>{" "}
                        <span className="text-muted">
                          ({Object.keys(x.engines)
                            .map((e) => ENGINES[e as EngineId]?.label ?? e)
                            .join(", ")}
                          {x.count > 1 ? `, ${x.count} times` : ""})
                        </span>
                      </p>
                      <p className="mt-1 text-muted">
                        Contradicts: {x.fact} <span className="text-subtle">· {x.explanation}</span>
                      </p>
                      {report.lastCheck?.scan_id && (
                        <Link className="mt-1 inline-block text-xs text-brand hover:underline" href={checkAnswerHref(x.responseId)}>
                          View answer
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </ClaudeBox>
      )}

      {scan && (
        <Card className="p-0">
          <div className="px-5 pt-5">
            <CardHeader
              title={`What AI says about ${report.brandName}`}
              description={`Sentences that name you, merged when identical, most repeated first.${report.sentenceTotal > report.sentences.length ? ` Showing ${report.sentences.length} of ${report.sentenceTotal}.` : ""}`}
            />
          </div>
          {report.sentences.length === 0 ? (
            <p className="px-5 pt-3 pb-5 text-sm text-muted">No answer in this scan names you in a full sentence.</p>
          ) : (
            <ul className="mt-3 divide-y divide-border border-t border-border">
              {report.sentences.map((s, i) => (
                <li key={i} className="flex flex-wrap items-start justify-between gap-3 px-5 py-2.5 text-sm">
                  <span className="min-w-0 flex-1 break-words">{s.text}</span>
                  <span className="flex shrink-0 flex-wrap items-center gap-2 text-xs text-muted">
                    <Badge tone={TONE[s.tone].tone}>{TONE[s.tone].label}</Badge>
                    <span>
                      {s.count}× · {Object.keys(s.engines).map((e) => ENGINES[e as EngineId]?.label ?? e).join(", ")}
                    </span>
                    <Link className="text-brand hover:underline" href={answerHref(s.responseId)}>
                      View
                    </Link>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}

function FactItem({
  fact,
  coverage,
  engines,
  answerHref,
  canRun,
  updateAction,
  deleteAction
}: {
  fact: Fact;
  coverage: FactCoverage | null;
  engines: EngineId[];
  answerHref: (id: string) => string;
  canRun: boolean;
  updateAction: Parameters<typeof FactForm>[0]["action"];
  deleteAction: Parameters<typeof ActionForm>[0]["action"];
}) {
  return (
    <li className="px-5 py-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="break-words font-medium">{fact.fact}</p>
          <p className="mt-0.5 text-xs text-subtle">Keywords: {fact.keywords.join(", ") || "none"}</p>
        </div>
        {coverage && (
          <span className="shrink-0">
            {coverage.status === "covered" ? (
              <Badge tone="success">Stated</Badge>
            ) : coverage.status === "gap" ? (
              <Badge tone="warning">Gap: never stated</Badge>
            ) : (
              <Badge>No answers mention you</Badge>
            )}
          </span>
        )}
      </div>
      {coverage && coverage.of > 0 && (
        <div className="mt-2 grid gap-2 md:grid-cols-[minmax(0,16rem)_1fr]">
          <div className="text-xs text-muted">
            <Meter value={coverage.share} label="of answers that mention you state this fact" />
            <span>
              {coverage.matched} of {coverage.of} answers that mention you
            </span>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
            {engines.map((e) => {
              const c = coverage.byEngine[e];
              return (
                <span key={e} className="inline-flex items-center gap-1">
                  <EngineName engine={e} /> {c && c.of ? `${pct(c.share)} (${c.matched}/${c.of})` : "–"}
                </span>
              );
            })}
          </div>
        </div>
      )}
      {coverage?.example && (
        <p className="mt-2 text-sm text-muted">
          “{coverage.example.text}”{" "}
          <span className="text-xs text-subtle">
            {coverage.example.count > 1 ? `Repeated ${coverage.example.count} times · ` : ""}
            <Link className="text-brand hover:underline" href={answerHref(coverage.example.responseId)}>
              View a {ENGINES[coverage.example.engine as EngineId]?.label ?? coverage.example.engine} answer
            </Link>
          </span>
        </p>
      )}
      {canRun && (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs text-muted hover:text-foreground">Edit or delete</summary>
          <div className="mt-2 flex flex-col gap-3 rounded-lg border border-border bg-surface-2 p-3">
            <FactForm action={updateAction} fact={fact} submit="Save fact" />
            <ActionForm action={deleteAction} compact confirm="Delete this fact?">
              <SubmitButton variant="danger" size="sm" pending="Deleting…">
                Delete fact
              </SubmitButton>
            </ActionForm>
          </div>
        </details>
      )}
    </li>
  );
}

function FactForm({ action, fact, submit }: { action: Parameters<typeof ActionForm>[0]["action"]; fact?: Fact; submit: string }) {
  const id = fact?.id ?? "new";
  return (
    <ActionForm action={action} className="mt-3 flex flex-col gap-3">
      <div className="grid gap-3 md:grid-cols-[12rem_1fr]">
        <Field label="Category" htmlFor={`category-${id}`}>
          <Input id={`category-${id}`} name="category" list="fact-categories" maxLength={40} defaultValue={fact?.category ?? ""} />
        </Field>
        <Field label="Fact" htmlFor={`fact-${id}`}>
          <Textarea id={`fact-${id}`} name="fact" rows={2} maxLength={500} required defaultValue={fact?.fact ?? ""} />
        </Field>
      </div>
      <Field label="Keywords (optional)" htmlFor={`keywords-${id}`} hint={`Comma separated, up to ${MAX_KEYWORDS}. Leave empty and we pick them from the fact.`}>
        <Input id={`keywords-${id}`} name="keywords" defaultValue={fact?.keywords.join(", ") ?? ""} />
      </Field>
      <div>
        <SubmitButton pending="Saving…">{submit}</SubmitButton>
      </div>
    </ActionForm>
  );
}
