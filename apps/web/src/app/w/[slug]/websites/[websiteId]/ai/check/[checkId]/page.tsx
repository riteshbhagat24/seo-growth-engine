import Link from "next/link";
import { notFound } from "next/navigation";
import { can } from "@sge/core";
import { getContentCheck } from "@sge/geo";
import { ActionForm, SubmitButton } from "@/components/form";
import { Card, CardHeader, LinkButton } from "@/components/ui";
import { db } from "@/lib/db";
import { lockedSection } from "@/lib/plan";
import { currentActor, requireWorkspace } from "@/lib/session";
import { ClaudeBox } from "../../assist-ui";
import { deleteContentCheckAction, reviewContentCheckAction } from "../../content-actions";
import { scanDate } from "../../ui";
import { CheckList, FactList, ScoreHeader } from "../results";

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function SavedCheckPage({ params }: PageProps<"/w/[slug]/websites/[websiteId]/ai/check/[checkId]">) {
  const { slug, websiteId, checkId } = await params;
  const locked = await lockedSection(slug, "ai");
  if (locked) return locked;
  if (!ID_RE.test(checkId)) notFound();
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  const check = await getContentCheck(db(), actor, access, websiteId, checkId);
  if (!check) notFound();
  const base = `/w/${slug}/websites/${websiteId}/ai`;
  const canRun = can(access.role, "work.run");

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <Link href={`${base}/check`} className="text-sm text-muted hover:text-foreground hover:underline">
            ← Content check
          </Link>
          <h2 className="mt-1 break-words text-lg font-semibold">{check.title || "Untitled draft"}</h2>
          <p className="text-sm text-muted">
            Saved {scanDate(check.created_at)}
            {check.target_prompt ? ` · For: ${check.target_prompt}` : ""}
          </p>
        </div>
        {canRun && (
          <div className="flex items-center gap-2">
            <LinkButton variant="secondary" href={`${base}/check?from=${check.id}`}>
              Edit as new
            </LinkButton>
            <ActionForm action={deleteContentCheckAction.bind(null, slug, websiteId, check.id)} confirm="Delete this saved check?" compact>
              <SubmitButton variant="ghost" pending="Deleting…">
                Delete
              </SubmitButton>
            </ActionForm>
          </div>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <div className="flex flex-col gap-6">
          <ClaudeBox
            title="Claude review"
            description="Claude Haiku reads the draft with these results and suggests 3 to 6 specific edits."
            what="Claude review"
            availability={check.reviewAvailability}
            action={reviewContentCheckAction.bind(null, slug, websiteId, check.id)}
            button={check.review ? "Review again" : "Ask Claude to review"}
            pending="Reviewing…"
            canRun={canRun}
          >
            {check.review && (
              <div className="mt-4 border-t border-border pt-4">
                <p className="text-sm">{check.review.summary}</p>
                <ol className="mt-3 flex flex-col gap-3">
                  {check.review.suggestions.map((s, i) => (
                    <li key={i} className="rounded-lg border border-border bg-surface-2 p-3 text-sm">
                      <p className="font-medium">
                        {i + 1}. {s.title}
                      </p>
                      <p className="mt-1 text-muted">{s.detail}</p>
                      {s.quote && <blockquote className="mt-2 border-l-2 border-border-strong pl-3 text-xs text-subtle italic">{s.quote}</blockquote>}
                    </li>
                  ))}
                </ol>
                <p className="mt-3 text-xs text-subtle">
                  {check.review.model} · {scanDate(check.review.created_at)}
                </p>
              </div>
            )}
          </ClaudeBox>
          <Card>
            <CardHeader title="Draft" description={`${check.word_count.toLocaleString("en-US")} words`} />
            <pre className="max-h-[40rem] overflow-auto whitespace-pre-wrap break-words rounded-lg bg-surface-2 p-3 font-mono text-xs">{check.body}</pre>
          </Card>
        </div>
        <div className="flex flex-col gap-4">
          <Card>
            <ScoreHeader result={check.results} />
          </Card>
          <Card className="py-2">
            <CheckList result={check.results} />
          </Card>
          <Card>
            <h3 className="mb-2 font-semibold">Brand facts</h3>
            <FactList result={check.results} />
          </Card>
        </div>
      </div>
    </div>
  );
}
