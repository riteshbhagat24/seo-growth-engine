import Link from "next/link";
import { Lightbulb } from "lucide-react";
import { can } from "@sge/core";
import { ENGINES, isEngineId, listIdeas, STAGES, type IdeaRow, type IdeaStatus } from "@sge/geo";
import { ActionForm, SubmitButton } from "@/components/form";
import { Badge, Card, EmptyState, Segmented } from "@/components/ui";
import { db } from "@/lib/db";
import { lockedSection } from "@/lib/plan";
import { currentActor, requireWorkspace } from "@/lib/session";
import { ClaudeBox } from "../assist-ui";
import { setIdeaStatusAction, suggestIdeasAction, trackIdeaAction } from "../content-actions";
import { NoScanYet, ReportHeader, STAGE_LABELS } from "../ui";

const SOURCE_LABELS = { searches: "Engine searches", generated: "Template", claude: "Claude" } as const;
const STATUS_TABS: { key: IdeaStatus; label: string }[] = [
  { key: "new", label: "New" },
  { key: "tracked", label: "Tracked" },
  { key: "dismissed", label: "Dismissed" }
];

const names = (list: string[]) => (list.length <= 1 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);

function evidenceLine(idea: IdeaRow): string | null {
  if (idea.source !== "searches") return null;
  const count = Number(idea.evidence.count ?? 0);
  const engines = (Array.isArray(idea.evidence.engines) ? idea.evidence.engines : []).map((e) => (isEngineId(String(e)) ? ENGINES[e as keyof typeof ENGINES].label : String(e)));
  const scans = Number(idea.evidence.scans ?? 0);
  return `Searched ${count === 1 ? "once" : count === 2 ? "twice" : `${count} times`} by ${names(engines)} in the last ${scans === 1 ? "scan" : `${scans} scans`}.`;
}

export default async function IdeasPage({ params, searchParams }: PageProps<"/w/[slug]/websites/[websiteId]/ai/ideas">) {
  const { slug, websiteId } = await params;
  const locked = await lockedSection(slug, "ai");
  if (locked) return locked;
  const sp = await searchParams;
  const status: IdeaStatus = sp.status === "tracked" || sp.status === "dismissed" ? sp.status : "new";
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  const page = await listIdeas(db(), actor, access, websiteId);
  const base = `/w/${slug}/websites/${websiteId}/ai`;
  if (!page.hasSettings) return <NoScanYet base={base} hasSettings={false} />;
  const canRun = can(access.role, "work.run");
  const shown = page.ideas.filter((i) => i.status === status);
  const full = page.prompts.count >= page.prompts.max;

  return (
    <div className="flex flex-col gap-6">
      <ReportHeader
        title="Prompt ideas"
        description="Questions worth tracking: searches the engines ran while answering your prompts, templates for your category and competitors, and optional suggestions from Claude."
      >
        <Link href={`${base}/prompts`} className="text-sm text-muted hover:text-foreground hover:underline">
          {page.prompts.count} of {page.prompts.max} prompts tracked
        </Link>
      </ReportHeader>

      <ClaudeBox
        title="Ask Claude for ideas"
        description="Claude reads your brand, category, competitors and tracked prompts, then suggests 10 to 15 questions buyers ask, across all four buying stages."
        what="Suggesting ideas with Claude"
        availability={page.claude}
        action={suggestIdeasAction.bind(null, slug, websiteId)}
        button="Suggest ideas"
        pending="Asking Claude…"
        canRun={canRun}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          label="Idea status"
          current={status}
          items={STATUS_TABS.map((t) => ({ key: t.key, label: `${t.label} (${page.counts[t.key]})`, href: `${base}/ideas${t.key === "new" ? "" : `?status=${t.key}`}` }))}
        />
        <p className="text-xs text-muted">
          {page.scans
            ? `Searches come from the last ${page.scans === 1 ? "scan" : `${page.scans} scans`} (${page.searchesFound} distinct).`
            : "Run a scan to get ideas from the searches engines run."}
        </p>
      </div>

      {full && status === "new" && shown.length > 0 && (
        <p className="rounded-lg border border-warning/25 bg-warning/10 px-3 py-2 text-sm text-warning">
          You track {page.prompts.max} prompts, the most allowed. Switch one off on the <Link className="underline" href={`${base}/prompts`}>Prompts page</Link> to track a new idea.
        </p>
      )}

      {shown.length === 0 ? (
        <EmptyState icon={<Lightbulb className="size-5" />} title={status === "new" ? "No new ideas" : status === "tracked" ? "No tracked ideas yet" : "Nothing dismissed"}>
          {status === "new"
            ? "Every idea so far is tracked or dismissed. New ones appear after scans, or ask Claude for more."
            : status === "tracked"
              ? "Ideas you track, and ideas that match a prompt you already track, show here."
              : "Ideas you dismiss show here, so you can bring them back."}
        </EmptyState>
      ) : (
        STAGES.map((stage) => {
          const group = shown.filter((i) => (i.stage ?? "discovery") === stage);
          if (!group.length) return null;
          return (
            <section key={stage} aria-labelledby={`stage-${stage}`}>
              <h3 id={`stage-${stage}`} className="mb-2 text-sm font-semibold">
                {STAGE_LABELS[stage]} <span className="font-normal text-muted">({group.length})</span>
              </h3>
              <Card className="p-0">
                <ul className="divide-y divide-border">
                  {group.map((idea) => {
                    const evidence = evidenceLine(idea);
                    return (
                      <li key={idea.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3">
                        <div className="min-w-0 flex-1">
                          <p className="break-words font-medium">{idea.text}</p>
                          <p className="mt-0.5 text-sm text-muted">{idea.reason}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-subtle">
                            <Badge tone={idea.source === "claude" ? "brand" : "neutral"}>{SOURCE_LABELS[idea.source]}</Badge>
                            {evidence && <span>{evidence}</span>}
                          </div>
                        </div>
                        {canRun && (
                          <div className="flex shrink-0 items-center gap-1">
                            {idea.status === "new" && (
                              <>
                                {!full && (
                                  <ActionForm action={trackIdeaAction.bind(null, slug, websiteId, idea.id)} compact>
                                    <SubmitButton size="sm" pending="…">
                                      Track
                                    </SubmitButton>
                                  </ActionForm>
                                )}
                                <ActionForm action={setIdeaStatusAction.bind(null, slug, websiteId, idea.id, "dismissed")} compact>
                                  <SubmitButton variant="ghost" size="sm" pending="…">
                                    Dismiss
                                  </SubmitButton>
                                </ActionForm>
                              </>
                            )}
                            {idea.status === "tracked" && <Badge tone="success">Tracked</Badge>}
                            {idea.status === "dismissed" && (
                              <ActionForm action={setIdeaStatusAction.bind(null, slug, websiteId, idea.id, "new")} compact>
                                <SubmitButton variant="ghost" size="sm" pending="…">
                                  Restore
                                </SubmitButton>
                              </ActionForm>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </Card>
            </section>
          );
        })
      )}
    </div>
  );
}
