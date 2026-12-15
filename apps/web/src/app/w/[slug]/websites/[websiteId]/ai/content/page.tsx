import Link from "next/link";
import { CalendarDays } from "lucide-react";
import { can } from "@sge/core";
import {
  CONTENT_STATUS_LABELS,
  CONTENT_STATUSES,
  CONTENT_TYPE_LABELS,
  isMonth,
  listContent,
  monthGrid,
  shiftMonth,
  type ContentItem,
  type ContentStatus
} from "@sge/geo";
import { ActionForm, SubmitButton } from "@/components/form";
import { Badge, buttonClass, Card, CardHeader, cx, EmptyState, Segmented, Select } from "@/components/ui";
import { db } from "@/lib/db";
import { lockedSection } from "@/lib/plan";
import { currentActor, requireWorkspace } from "@/lib/session";
import { addSuggestionAction, createContentItemAction, setContentStatusAction } from "../content-actions";
import { NoScanYet, ReportHeader, scanDate } from "../ui";
import { ImpactLine, ItemForm } from "./item-form";

const STATUS_TONE: Record<ContentStatus, "neutral" | "warning" | "brand" | "success"> = { idea: "neutral", writing: "warning", review: "brand", published: "success" };
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const one = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : null);
const monthLabel = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
const dayLabel = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
/** The day an item sits on in the calendar: its due date, else when it went out. */
const dayOf = (i: ContentItem) => i.due_date ?? i.published_on;

export default async function ContentPlanPage({ params, searchParams }: PageProps<"/w/[slug]/websites/[websiteId]/ai/content">) {
  const { slug, websiteId } = await params;
  const locked = await lockedSection(slug, "ai");
  if (locked) return locked;
  const sp = await searchParams;
  const view = one(sp.view) === "board" ? "board" : "calendar";
  const today = new Date().toISOString().slice(0, 10);
  const month = isMonth(one(sp.month)) ? one(sp.month)! : today.slice(0, 7);
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  const page = await listContent(db(), actor, access, websiteId);
  const base = `/w/${slug}/websites/${websiteId}/ai`;
  if (!page.hasSettings) return <NoScanYet base={base} hasSettings={false} />;
  const canRun = can(access.role, "work.run");
  const itemHref = (id: string) => `${base}/content/${id}`;
  const counts = Object.fromEntries(CONTENT_STATUSES.map((s) => [s, page.items.filter((i) => i.status === s).length])) as Record<ContentStatus, number>;

  return (
    <div className="flex flex-col gap-6">
      <ReportHeader title="Content plan" description="Pages, pitches and listings that should win more AI mentions. Published items linked to a prompt show whether its visibility moved.">
        <Segmented
          label="View"
          current={view}
          items={[
            { key: "calendar", label: "Calendar", href: `${base}/content?month=${month}` },
            { key: "board", label: "Board", href: `${base}/content?view=board` }
          ]}
        />
      </ReportHeader>

      {page.suggestions.length > 0 && (
        <Card className="p-0">
          <div className="px-5 pt-5">
            <CardHeader
              title="Suggested from the latest scan"
              description={page.scan ? `Prompts where you're in fewer than a third of answers, and sites engines cite that name competitors but not you. Scan of ${scanDate(page.scan.created_at)}${page.scan.simulated ? " (simulated)" : ""}.` : undefined}
            />
          </div>
          <ul className="divide-y divide-border border-t border-border">
            {page.suggestions.map((s) => (
              <li key={s.key} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="break-words font-medium">{s.title}</p>
                  <p className="mt-0.5 text-sm text-muted">{s.reason}</p>
                  <div className="mt-1">
                    <Badge>{CONTENT_TYPE_LABELS[s.type]}</Badge>
                  </div>
                </div>
                {canRun && (
                  <ActionForm
                    action={addSuggestionAction.bind(null, slug, websiteId, { title: s.title, type: s.type, prompt_id: s.promptId ?? "", target_site: s.targetSite, source: s.key })}
                    compact
                  >
                    <SubmitButton size="sm" variant="secondary" pending="Adding…">
                      Add to plan
                    </SubmitButton>
                  </ActionForm>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {canRun && (
        <Card>
          <details>
            <summary className="cursor-pointer font-semibold">Add an item</summary>
            <div className="mt-4">
              <ItemForm action={createContentItemAction.bind(null, slug, websiteId)} prompts={page.prompts} submit="Add to plan" />
            </div>
          </details>
        </Card>
      )}

      {page.items.length === 0 ? (
        <EmptyState icon={<CalendarDays className="size-5" />} title="Nothing planned yet">
          Add an item, or start from a suggestion. Link items to a prompt to see, after publishing, whether AI answers mention you more.
        </EmptyState>
      ) : view === "board" ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {CONTENT_STATUSES.map((status) => (
            <section key={status} aria-labelledby={`col-${status}`} className="flex flex-col gap-2 rounded-xl border border-border bg-surface-2 p-3">
              <h3 id={`col-${status}`} className="text-sm font-semibold">
                {CONTENT_STATUS_LABELS[status]} <span className="font-normal text-muted">({counts[status]})</span>
              </h3>
              {page.items
                .filter((i) => i.status === status)
                .map((i) => (
                  <article key={i.id} className="rounded-lg border border-border bg-surface p-3 shadow-card">
                    <Link href={itemHref(i.id)} className="break-words font-medium hover:underline">
                      {i.title}
                    </Link>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                      <Badge>{CONTENT_TYPE_LABELS[i.type]}</Badge>
                      {i.due_date && <span>Due {dayLabel(i.due_date)}</span>}
                      {i.target_site && <span>· {i.target_site}</span>}
                    </div>
                    {i.prompt && <p className="mt-1 line-clamp-2 text-xs text-subtle">For: {i.prompt.text}</p>}
                    {i.impact && (
                      <div className="mt-1">
                        <ImpactLine impact={i.impact} />
                      </div>
                    )}
                    {canRun && (
                      <ActionForm key={i.status} action={setContentStatusAction.bind(null, slug, websiteId, i.id)} compact className="mt-2 flex items-center gap-1.5">
                        <label className="sr-only" htmlFor={`move-${i.id}`}>
                          Status of {i.title}
                        </label>
                        <Select id={`move-${i.id}`} name="status" defaultValue={i.status} className="h-7 flex-1 px-2 text-xs">
                          {CONTENT_STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {CONTENT_STATUS_LABELS[s]}
                            </option>
                          ))}
                        </Select>
                        <SubmitButton size="sm" variant="secondary" pending="…">
                          Move
                        </SubmitButton>
                      </ActionForm>
                    )}
                  </article>
                ))}
            </section>
          ))}
        </div>
      ) : (
        <Calendar month={month} today={today} items={page.items} base={`${base}/content`} itemHref={itemHref} />
      )}
    </div>
  );
}

function Calendar({ month, today, items, base, itemHref }: { month: string; today: string; items: ContentItem[]; base: string; itemHref: (id: string) => string }) {
  const grid = monthGrid(month);
  const byDay = new Map<string, ContentItem[]>();
  for (const i of items) {
    const d = dayOf(i);
    if (d) byDay.set(d, [...(byDay.get(d) ?? []), i]);
  }
  const undated = items.filter((i) => !dayOf(i));
  const inMonth = items.filter((i) => dayOf(i)?.startsWith(month)).length;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Link className={buttonClass("secondary")} href={`${base}?month=${shiftMonth(month, -1)}`} aria-label="Previous month">
            ←
          </Link>
          <h3 className="min-w-40 text-center font-semibold">{monthLabel(month)}</h3>
          <Link className={buttonClass("secondary")} href={`${base}?month=${shiftMonth(month, 1)}`} aria-label="Next month">
            →
          </Link>
          {month !== today.slice(0, 7) && (
            <Link className="text-sm text-muted hover:text-foreground hover:underline" href={base}>
              Today
            </Link>
          )}
        </div>
        <span className="text-xs text-muted">
          {inMonth} item{inMonth === 1 ? "" : "s"} this month
        </span>
      </div>
      <div className="overflow-x-auto rounded-xl border border-border bg-surface shadow-card">
        <table className="w-full min-w-[42rem] table-fixed border-collapse text-sm">
          <caption className="sr-only">Content plan for {monthLabel(month)}, by due date</caption>
          <thead>
            <tr>
              {WEEKDAYS.map((d) => (
                <th key={d} scope="col" className="border-b border-border px-2 py-2 text-left text-xs font-medium text-muted">
                  {d}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grid.days.map((week) => (
              <tr key={week[0]}>
                {week.map((day) => {
                  const list = byDay.get(day) ?? [];
                  const outside = !day.startsWith(month);
                  return (
                    <td key={day} className={cx("h-24 border-t border-l border-border p-1.5 align-top first:border-l-0", outside && "bg-surface-2/60")}>
                      <div className={cx("mb-1 text-xs", day === today ? "inline-grid size-5 place-items-center rounded-full bg-brand font-semibold text-brand-contrast" : outside ? "text-subtle" : "text-muted")}>
                        {Number(day.slice(8))}
                      </div>
                      <ul className="flex flex-col gap-1">
                        {list.map((i) => (
                          <li key={i.id}>
                            <Link
                              href={itemHref(i.id)}
                              className={cx(
                                "block truncate rounded border px-1.5 py-0.5 text-xs hover:underline",
                                i.status === "published" ? "border-success/25 bg-success/10" : i.status === "idea" ? "border-border bg-surface-2" : "border-brand/25 bg-brand/10"
                              )}
                              title={`${i.title} (${CONTENT_STATUS_LABELS[i.status]})`}
                            >
                              {i.title}
                              <span className="sr-only"> ({CONTENT_STATUS_LABELS[i.status]})</span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {undated.length > 0 && (
        <Card className="p-0">
          <h3 className="px-5 pt-4 pb-2 text-sm font-semibold">No due date ({undated.length})</h3>
          <ul className="divide-y divide-border border-t border-border">
            {undated.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-sm">
                <Link href={itemHref(i.id)} className="min-w-0 flex-1 break-words hover:underline">
                  {i.title}
                </Link>
                <span className="flex items-center gap-1.5">
                  <Badge>{CONTENT_TYPE_LABELS[i.type]}</Badge>
                  <Badge tone={STATUS_TONE[i.status]}>{CONTENT_STATUS_LABELS[i.status]}</Badge>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
