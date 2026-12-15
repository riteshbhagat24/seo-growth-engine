import Link from "next/link";
import { ListChecks } from "lucide-react";
import { listBacklinkTasks } from "@sge/backlinks";
import { can } from "@sge/core";
import { ActionForm, SubmitButton } from "@/components/form";
import { Badge, Card, CardHeader, EmptyState, Field, Input, Select } from "@/components/ui";
import { db } from "@/lib/db";
import { lockedSection } from "@/lib/plan";
import { currentActor, requireWorkspace } from "@/lib/session";
import { resolveTaskAction } from "../actions";
import { fmtWhen } from "../ui";

/** Which resolutions make sense for each task type. */
const OPTIONS: Record<string, [string, string][]> = {
  manual_submission: [["submitted_manually", "I submitted it (add the listing URL if published)"], ["dismiss", "Skip this destination"]],
  captcha_required: [["submitted_manually", "I submitted it myself"], ["dismiss", "Skip this destination"]],
  email_verification: [["resume", "I verified the email"], ["submitted_manually", "Submitted; add the listing URL"], ["dismiss", "Skip"]],
  login_required: [["submitted_manually", "I submitted it with my own account"], ["dismiss", "Skip"]],
  manual_review: [["resume", "Checked: safe to try again"], ["submitted_manually", "It was submitted; add the URL"], ["dismiss", "Skip"]],
  adapter_error: [["resume", "Fixed: try again"], ["dismiss", "Give up on this destination"]],
  outreach_send: [["mark_sent", "I sent the approved message"], ["dismiss", "Don't send"]],
  outreach_reply: [["dismiss", "Done"]],
  recovery: [["dismiss", "Done"]],
  profile_incomplete: [["dismiss", "Done"]]
};

/** A submission that was already reported and is waiting for its published URL can only be given one, or skipped. */
const AWAITING_URL: [string, string][] = [["submitted_manually", "Add the listing URL"], ["dismiss", "Skip: stop checking this site"]];

const optionsFor = (t: { task_type: string; submission_status: string | null }) =>
  t.submission_status === "PENDING_VERIFICATION" ? AWAITING_URL : (OPTIONS[t.task_type] ?? [["dismiss", "Done"]]);

export default async function TasksPage({ params }: PageProps<"/w/[slug]/websites/[websiteId]/backlinks/tasks">) {
  const { slug, websiteId } = await params;
  const locked = await lockedSection(slug, "backlinks");
  if (locked) return locked;
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  const tasks = await listBacklinkTasks(db(), actor, access, websiteId);
  const canRun = can(access.role, "work.run");
  const base = `/w/${slug}/websites/${websiteId}/backlinks`;

  if (tasks.length === 0)
    return (
      <EmptyState icon={<ListChecks className="size-5" />} title="No open tasks">
        CAPTCHAs, logins, email verification and manual-only destinations become tasks here, with everything prepared.
      </EmptyState>
    );

  return (
    <div className="flex flex-col gap-4">
      {tasks.map((t) => {
        const prepared = (t.payload?.prepared_values ?? t.payload?.values) as Record<string, string | null> | undefined;
        const assets = t.payload?.assets as { type: string; title: string | null; body: string }[] | undefined;
        return (
          <Card key={t.id}>
            <CardHeader
              title={t.title}
              description={`Opened ${fmtWhen(t.created_at)}${t.due_at ? ` · due ${fmtWhen(t.due_at)}` : ""}`}
              actions={<Badge tone="warning">{t.task_type.replace(/_/g, " ")}</Badge>}
            />
            <p className="whitespace-pre-line text-sm">{t.instructions}</p>
            {t.submission_id && (
              <Link href={`${base}/submissions/${t.submission_id}`} className="mt-1 inline-block text-sm text-brand hover:underline">
                Submission history
              </Link>
            )}
            {prepared && (
              <details className="mt-3 text-sm">
                <summary className="cursor-pointer text-brand">Prepared values (copy and paste)</summary>
                <dl className="mt-2 grid gap-1">
                  {Object.entries(prepared)
                    .filter(([, v]) => v)
                    .map(([k, v]) => (
                      <div key={k} className="flex gap-2">
                        <dt className="w-40 shrink-0 text-muted">{k.replace(/_/g, " ")}</dt>
                        <dd className="min-w-0 whitespace-pre-wrap break-words">{v}</dd>
                      </div>
                    ))}
                </dl>
              </details>
            )}
            {assets && assets.length > 0 && (
              <details className="mt-2 text-sm">
                <summary className="cursor-pointer text-brand">Prepared content</summary>
                {assets.map((a) => (
                  <div key={a.type} className="mt-2">
                    <div className="font-medium">{a.type.replace(/_/g, " ")}</div>
                    <pre className="whitespace-pre-wrap font-sans text-muted">{a.body}</pre>
                  </div>
                ))}
              </details>
            )}
            {canRun && (
              <ActionForm action={resolveTaskAction.bind(null, slug, websiteId, t.id)} className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                <Field label="What happened" htmlFor={`action-${t.id}`}>
                  <Select id={`action-${t.id}`} name="action" defaultValue={optionsFor(t)[0]![0]}>
                    {optionsFor(t).map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t.destination_domain ? `Listing URL on ${t.destination_domain}` : "Published URL on the other site"} htmlFor={`url-${t.id}`}>
                  <Input id={`url-${t.id}`} name="live_url" type="url" placeholder={`https://${t.destination_domain ?? "…"}/…`} />
                </Field>
                <SubmitButton>Save</SubmitButton>
                <p className="text-xs text-muted sm:col-span-3">
                  The page on {t.destination_domain ?? "the other site"} that shows your listing or article, not a page on your own website. Leave it empty
                  if it isn&apos;t live yet.
                </p>
              </ActionForm>
            )}
          </Card>
        );
      })}
    </div>
  );
}
