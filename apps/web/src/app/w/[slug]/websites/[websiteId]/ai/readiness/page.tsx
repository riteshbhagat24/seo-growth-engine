import Link from "next/link";
import { notFound } from "next/navigation";
import { ScanSearch } from "lucide-react";
import { AppError, can, isUuidLike } from "@sge/core";
import { aiReadinessReport } from "@sge/geo";
import { PURPOSE_LABEL, READINESS_GROUP_LABEL, type BotVerdict, type ReadinessCheck, type ReadinessGroup } from "@sge/seo-rules";
import { ScoreRing, Sparkline, Stat } from "@/components/audit-ui";
import { ActionForm, SubmitButton } from "@/components/form";
import { Alert, Badge, Card, CardHeader, EmptyState } from "@/components/ui";
import { db } from "@/lib/db";
import { lockedSection } from "@/lib/plan";
import { currentActor, requireWorkspace } from "@/lib/session";
import { startAuditAction } from "../../audits/actions";
import { AccessBadge, BAND_LABEL, BAND_TONE, Note, points, StatusMark } from "../technical-ui";
import { ReportHeader, scanDate } from "../ui";

const GROUPS: ReadinessGroup[] = ["access", "discovery", "content"];

export default async function ReadinessPage({ params, searchParams }: PageProps<"/w/[slug]/websites/[websiteId]/ai/readiness">) {
  const { slug, websiteId } = await params;
  const locked = await lockedSection(slug, "ai");
  if (locked) return locked;
  const sp = await searchParams;
  const auditParam = typeof sp.audit === "string" && isUuidLike(sp.audit) ? sp.audit : null;
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  const r = await aiReadinessReport(db(), actor, access, websiteId, auditParam).catch((e) => {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  });
  const site = `/w/${slug}/websites/${websiteId}`;
  const path = `${site}/ai/readiness`;
  const canRun = can(access.role, "work.run");
  const runButton = (label: string, variant: "primary" | "secondary" = "primary") =>
    canRun && !r.running ? (
      <ActionForm action={startAuditAction.bind(null, slug, websiteId)}>
        <SubmitButton variant={variant} pending="Starting…">
          {label}
        </SubmitButton>
      </ActionForm>
    ) : null;
  const running = r.running && (
    <Alert>
      A site audit is running.{" "}
      <Link className="font-medium underline" href={`${site}/audits/${r.running.id}`}>
        Follow it
      </Link>
      . AI readiness updates when it finishes.
    </Alert>
  );

  if (!r.audit)
    return (
      <div className="flex flex-col gap-4">
        {running}
        <EmptyState icon={<ScanSearch className="size-5" />} title="Run a site audit to check AI readiness" action={runButton("Run a site audit")}>
          We check whether AI assistants and AI search can reach, read and quote {r.website.domain}: robots.txt rules for 16 AI bots, llms.txt, the sitemap, and
          whether the text is there without JavaScript. It uses the site audit&apos;s crawl, so there are no extra requests.
        </EmptyState>
      </div>
    );

  const a = r.audit;
  const ai = a.ai;
  const scored = r.history.filter((h) => h.score !== null).reverse();

  return (
    <div className="flex flex-col gap-6">
      <ReportHeader
        title="AI readiness"
        description={`Can AI assistants and AI search reach, read and quote ${r.website.domain}? Scored from the site audit's crawl, with no extra requests.`}
      >
        {r.history.length > 1 && (
          <details className="relative">
            <summary className="cursor-pointer list-none rounded-lg border border-border-strong bg-surface px-3 py-1.5 text-sm shadow-card hover:bg-surface-2">
              Audit: {scanDate(a.createdAt)} ▾
            </summary>
            <ul className="absolute right-0 z-10 mt-1 max-h-72 w-64 overflow-auto rounded-lg border border-border bg-surface p-1 text-sm shadow-card">
              {r.history.map((h) => (
                <li key={h.id}>
                  <Link
                    href={`${path}?audit=${h.id}`}
                    aria-current={h.id === a.id ? "true" : undefined}
                    className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-surface-2 aria-[current=true]:font-medium"
                  >
                    <span>{scanDate(h.createdAt)}</span>
                    <span className="text-xs text-subtle tabular-nums">{h.score === null ? "not scored" : h.score}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </details>
        )}
        {runButton("Run a new audit", "secondary")}
      </ReportHeader>
      {running}

      {!ai ? (
        <Alert tone="warning">
          This audit ran before AI readiness was added, so it has no score. Run a new audit to see it.
        </Alert>
      ) : (
        <>
          <Card>
            <div className="flex flex-wrap items-center gap-8">
              <ScoreRing score={ai.score} label="AI readiness" />
              <div className="flex flex-1 flex-col gap-4">
                <div className="flex flex-wrap items-center gap-3">
                  <Badge tone={BAND_TONE[ai.band]}>{BAND_LABEL[ai.band]}</Badge>
                  <span className="text-sm text-muted">
                    From the{" "}
                    <Link className="text-brand hover:underline" href={`${site}/audits/${a.id}`}>
                      site audit of {scanDate(a.createdAt)}
                    </Link>
                  </span>
                  {scored.length > 1 && <Sparkline values={scored.map((h) => h.score!)} label="AI readiness over recent audits" />}
                </div>
                <dl className="grid grid-cols-2 gap-x-8 gap-y-4 sm:grid-cols-4">
                  <Stat label="Checks passed">
                    {ai.checks.filter((c) => c.status === "pass").length}
                    <span className="text-base font-normal text-muted"> / {ai.checks.filter((c) => c.status !== "skip").length}</span>
                  </Stat>
                  <Stat label="AI bots blocked">{ai.bots.filter((b) => b.allowed === false).length}</Stat>
                  <Stat label="Homepage words">{ai.homepage?.words?.toLocaleString("en-IN") ?? "–"}</Stat>
                  <Stat label="Pages checked">{ai.pagesChecked}</Stat>
                </dl>
              </div>
            </div>
          </Card>

          {ai.limit && (
            <Alert tone="warning">
              The score is held at {ai.limit.score} because {ai.limit.reason}. Until that&apos;s fixed, AI tools can&apos;t use the site however well the rest is
              done.
            </Alert>
          )}

          {ai.topFixes.length > 0 && (
            <Card>
              <CardHeader title="Fix these first" description="The checks that would add the most to the score." />
              <ol className="flex flex-col gap-3">
                {ai.topFixes.map((id, i) => {
                  const c = ai.checks.find((x) => x.id === id);
                  if (!c) return null;
                  return (
                    <li key={id} className="flex gap-3">
                      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-brand text-xs font-semibold text-brand-contrast">{i + 1}</span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium">
                          {c.label} <span className="font-normal text-subtle">· up to {points(c.weight - c.points)} points</span>
                        </p>
                        <p className="mt-0.5 text-sm text-muted">{c.fix}</p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </Card>
          )}

          {GROUPS.map((g) => (
            <Card key={g}>
              <CardHeader title={READINESS_GROUP_LABEL[g]} description={groupNote(g)} />
              <ul className="divide-y divide-border">
                {ai.checks
                  .filter((c) => c.group === g)
                  .map((c) => (
                    <CheckRow key={c.id} c={c} />
                  ))}
              </ul>
            </Card>
          ))}

          <Card>
            <CardHeader
              title="AI bots and robots.txt"
              description="Whether each bot may read the homepage, and the robots.txt line that decides it. Search and assistant bots matter most: they fetch pages to answer questions and cite them."
            />
            <BotTable bots={ai.bots} />
            <div className="mt-4">
              <Note>
                Bots follow the most specific group that names them; others fall back to <code>User-agent: *</code>. Training bots only affect what future models
                learn, not AI search. See which bots actually visit on the{" "}
                <Link className="underline" href={`${site}/ai/crawlers`}>
                  AI crawlers
                </Link>{" "}
                tab.
              </Note>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

function groupNote(g: ReadinessGroup) {
  return g === "access"
    ? "Can AI bots fetch the site, and are they allowed to quote it?"
    : g === "discovery"
      ? "Can AI tools find your pages?"
      : "Can they read and understand the homepage?";
}

function CheckRow({ c }: { c: ReadinessCheck }) {
  return (
    <li className="py-3">
      <details className="group">
        <summary className="flex cursor-pointer list-none items-start gap-3">
          <StatusMark status={c.status} />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">{c.label}</p>
            <p className="mt-0.5 text-sm break-words text-muted">{c.found}</p>
          </div>
          <span className="shrink-0 text-xs text-subtle tabular-nums">
            {c.status === "skip" ? "not scored" : `${points(c.points)} / ${c.weight}`}
          </span>
          <span className="shrink-0 text-xs text-subtle transition group-open:rotate-180" aria-hidden>
            ▾
          </span>
        </summary>
        <div className="mt-2 ml-9 flex flex-col gap-2 text-sm">
          <p>
            <span className="font-medium">Why it matters: </span>
            <span className="text-muted">{c.why}</span>
          </p>
          {c.fix && c.status !== "pass" && (
            <p>
              <span className="font-medium">How to fix: </span>
              <span className="text-muted">{c.fix}</span>
            </p>
          )}
          {!!c.examples?.length && (
            <div>
              <p className="font-medium">Examples</p>
              <ul className="mt-1 flex flex-col gap-0.5">
                {c.examples.map((u) => (
                  <li key={u} className="truncate text-muted" title={u}>
                    {u}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </details>
    </li>
  );
}

function BotTable({ bots }: { bots: BotVerdict[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs text-muted">
            <th className="py-2 pr-3 font-medium">Bot</th>
            <th className="py-2 pr-3 font-medium">Used for</th>
            <th className="py-2 pr-3 font-medium">Homepage</th>
            <th className="py-2 font-medium">Deciding rule</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {bots.map((b) => (
            <tr key={b.id}>
              <td className="py-2 pr-3">
                <span className="font-medium">{b.name}</span>
                <span className="block text-xs text-subtle">{b.company}</span>
              </td>
              <td className="py-2 pr-3 text-muted">{PURPOSE_LABEL[b.purpose]}</td>
              <td className="py-2 pr-3">
                <AccessBadge allowed={b.allowed} />
              </td>
              <td className="py-2 text-xs text-muted">
                {b.line ? (
                  <>
                    <code className="rounded bg-surface-2 px-1.5 py-0.5 break-all">{b.line}</code>
                    {b.group && <span className="ml-1.5 text-subtle">in {b.group === "*" ? "User-agent: *" : `its own group`}</span>}
                  </>
                ) : b.allowed === null ? (
                  "Couldn't be judged"
                ) : !b.allowed ? (
                  "robots.txt couldn't be read, so bots stay away"
                ) : b.group ? (
                  "No rule matches, so it's allowed"
                ) : (
                  "No rules for it, so it's allowed"
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
