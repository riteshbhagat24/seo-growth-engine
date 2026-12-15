import Link from "next/link";
import { notFound } from "next/navigation";
import { can } from "@sge/core";
import { CONTENT_STATUS_LABELS, CONTENT_TYPE_LABELS, getContentItem } from "@sge/geo";
import { ActionForm, SubmitButton } from "@/components/form";
import { Badge, Card, CardHeader, cx } from "@/components/ui";
import { db } from "@/lib/db";
import { lockedSection } from "@/lib/plan";
import { currentActor, requireWorkspace } from "@/lib/session";
import { deleteContentItemAction, updateContentItemAction } from "../../content-actions";
import { pct, scanDate } from "../../ui";
import { ImpactLine, ItemForm } from "../item-form";

const dayLabel = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export default async function ContentItemPage({ params }: PageProps<"/w/[slug]/websites/[websiteId]/ai/content/[itemId]">) {
  const { slug, websiteId, itemId } = await params;
  const locked = await lockedSection(slug, "ai");
  if (locked) return locked;
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  if (!/^[0-9a-f-]{36}$/i.test(itemId)) notFound();
  const item = await getContentItem(db(), actor, access, websiteId, itemId);
  if (!item) notFound();
  const base = `/w/${slug}/websites/${websiteId}/ai`;
  const canRun = can(access.role, "work.run");
  const publishedDay = item.status === "published" ? item.published_on : null;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href={`${base}/content`} className="text-sm text-muted hover:text-foreground hover:underline">
          ← Content plan
        </Link>
        <h2 className="mt-1 break-words text-lg font-semibold">{item.title}</h2>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
          <Badge>{CONTENT_TYPE_LABELS[item.type]}</Badge>
          <Badge tone={item.status === "published" ? "success" : "neutral"}>{CONTENT_STATUS_LABELS[item.status]}</Badge>
          {item.due_date && <span>Due {dayLabel(item.due_date)}</span>}
          {publishedDay && <span>Published {dayLabel(publishedDay)}</span>}
          {item.published_url && (
            <a href={item.published_url} target="_blank" rel="noopener noreferrer nofollow" className="text-brand hover:underline">
              View page ↗
            </a>
          )}
        </div>
      </div>

      <Card>
        <CardHeader
          title="Did it help?"
          description={
            item.prompt
              ? `Visibility for "${item.prompt.text}": the share of answers that mention you, in every scan that asked it.`
              : "Link this item to a prompt to see whether AI answers mention you more after it goes out."
          }
        />
        {item.prompt && (
          <>
            {item.status === "published" ? (
              <p className="mb-3">
                <ImpactLine impact={item.impact} />
              </p>
            ) : (
              <p className="mb-3 text-sm text-muted">Once this is published, the scans before and after are compared here.</p>
            )}
            {item.history.length === 0 ? (
              <p className="text-sm text-muted">No finished scan has asked this prompt yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <caption className="sr-only">Visibility per scan</caption>
                  <thead>
                    <tr className="text-left text-xs text-muted">
                      <th scope="col" className="py-1.5 pr-4 font-medium">
                        Scan
                      </th>
                      <th scope="col" className="py-1.5 pr-4 font-medium">
                        Answers
                      </th>
                      <th scope="col" className="py-1.5 pr-4 font-medium">
                        Mention you
                      </th>
                      <th scope="col" className="py-1.5 font-medium">
                        Visibility
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {item.history.map((h) => {
                      const day = new Date(h.date).toISOString().slice(0, 10);
                      const after = publishedDay && day > publishedDay;
                      return (
                        <tr key={h.scanId} className={cx("border-t border-border", after && "bg-success/5")}>
                          <td className="py-1.5 pr-4">
                            <Link className="hover:underline" href={`${base}/prompts?scan=${h.scanId}`}>
                              {scanDate(h.date)}
                            </Link>
                            {publishedDay && day === publishedDay && <span className="ml-1 text-xs text-subtle">(publish day)</span>}
                            {after && <span className="ml-1 text-xs text-success">after</span>}
                          </td>
                          <td className="py-1.5 pr-4 tabular-nums">{h.n}</td>
                          <td className="py-1.5 pr-4 tabular-nums">{h.mentioned}</td>
                          <td className="py-1.5 tabular-nums">{pct(h.visibility)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </Card>

      {canRun ? (
        <Card>
          <CardHeader title="Edit" />
          <ItemForm key={item.updated_at.toString()} action={updateContentItemAction.bind(null, slug, websiteId, item.id)} item={item} prompts={item.prompts} submit="Save" />
          <div className="mt-6 border-t border-border pt-4">
            <ActionForm action={deleteContentItemAction.bind(null, slug, websiteId, item.id)} confirm="Delete this item from the plan?">
              <SubmitButton variant="danger" size="sm" pending="Deleting…">
                Delete item
              </SubmitButton>
            </ActionForm>
          </div>
        </Card>
      ) : (
        item.notes && (
          <Card>
            <CardHeader title="Notes" />
            <p className="whitespace-pre-wrap text-sm">{item.notes}</p>
          </Card>
        )
      )}
    </div>
  );
}
