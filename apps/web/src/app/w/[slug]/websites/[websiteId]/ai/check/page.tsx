import Link from "next/link";
import { can } from "@sge/core";
import { contentCheckSetup, getContentCheck } from "@sge/geo";
import { Badge, Card } from "@/components/ui";
import { db } from "@/lib/db";
import { lockedSection } from "@/lib/plan";
import { currentActor, requireWorkspace } from "@/lib/session";
import { saveContentCheckAction } from "../content-actions";
import { NoScanYet, ReportHeader, scanDate } from "../ui";
import { CheckEditor, type DraftStart } from "./editor";

const one = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : null);
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ContentCheckPage({ params, searchParams }: PageProps<"/w/[slug]/websites/[websiteId]/ai/check">) {
  const { slug, websiteId } = await params;
  const locked = await lockedSection(slug, "ai");
  if (locked) return locked;
  const sp = await searchParams;
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  const setup = await contentCheckSetup(db(), actor, access, websiteId);
  const base = `/w/${slug}/websites/${websiteId}/ai`;
  if (!setup.hasSettings) return <NoScanYet base={base} hasSettings={false} />;
  const from = one(sp.from);
  const source = from && ID_RE.test(from) ? await getContentCheck(db(), actor, access, websiteId, from) : null;
  const start: DraftStart = source
    ? { title: source.title, text: source.body, promptId: source.prompt_id, targetPrompt: source.target_prompt }
    : { title: "", text: "", promptId: null, targetPrompt: "" };

  return (
    <div className="flex flex-col gap-6">
      <ReportHeader
        title="Content check"
        description="Score a draft for how easily AI assistants can find, trust and quote it: a direct answer up top, question headings, facts and figures, sources and freshness."
      />
      {source && (
        <p className="text-sm text-muted">
          Editing a copy of “{source.title || "Untitled"}” from {scanDate(source.created_at)}. Saving makes a new check.
        </p>
      )}
      <CheckEditor
        key={source?.id ?? "new"}
        ctx={setup.ctx}
        prompts={setup.prompts}
        start={start}
        save={saveContentCheckAction.bind(null, slug, websiteId)}
        canSave={can(access.role, "work.run")}
      />

      {setup.checks.length > 0 && (
        <Card className="p-0">
          <h3 className="px-5 pt-5 pb-3 font-semibold">Saved checks</h3>
          <ul className="divide-y divide-border border-t border-border">
            {setup.checks.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5 text-sm">
                <div className="min-w-0 flex-1">
                  <Link href={`${base}/check/${c.id}`} className="break-words font-medium hover:underline">
                    {c.title || "Untitled draft"}
                  </Link>
                  {c.target_prompt && <p className="truncate text-xs text-subtle">For: {c.target_prompt}</p>}
                </div>
                <span className="flex items-center gap-2 text-xs text-muted">
                  {c.has_review && <Badge tone="brand">Claude review</Badge>}
                  <span className="tabular-nums">{c.word_count.toLocaleString("en-US")} words</span>
                  <Badge tone={c.score >= 80 ? "success" : c.score >= 60 ? "brand" : c.score >= 40 ? "warning" : "danger"}>{c.score}/100</Badge>
                  <span>{scanDate(c.created_at)}</span>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
