import { CONTENT_STATUS_LABELS, CONTENT_STATUSES, CONTENT_TYPE_LABELS, CONTENT_TYPES, type ContentItem, type Impact } from "@sge/geo";
import { ActionForm, SubmitButton, type FormAction } from "@/components/form";
import { cx, Field, Input, Select, Textarea } from "@/components/ui";
import { pct } from "../ui";

type PromptOption = { id: string; text: string; active: boolean };

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Add or edit a content plan item. Leaves `source` alone: only suggestions set it. */
export function ItemForm({ action, item, prompts, submit }: { action: FormAction; item?: ContentItem; prompts: PromptOption[]; submit: string }) {
  const id = item?.id ?? "new";
  const shown = prompts.filter((p) => p.active || p.id === item?.prompt_id);
  return (
    <ActionForm action={action} className="flex flex-col gap-4">
      <Field label="Title" htmlFor={`title-${id}`}>
        <Input id={`title-${id}`} name="title" required maxLength={200} defaultValue={item?.title ?? ""} placeholder="Best SEO agencies in Mumbai: how to choose" />
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Type" htmlFor={`type-${id}`}>
          <Select id={`type-${id}`} name="type" defaultValue={item?.type ?? "article"}>
            {CONTENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {CONTENT_TYPE_LABELS[t]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Status" htmlFor={`status-${id}`}>
          <Select id={`status-${id}`} name="status" defaultValue={item?.status ?? "idea"}>
            {CONTENT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {CONTENT_STATUS_LABELS[s]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Due date (optional)" htmlFor={`due-${id}`}>
          <Input id={`due-${id}`} name="due_date" type="date" defaultValue={item?.due_date ?? ""} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Prompt it should win (optional)" htmlFor={`prompt-${id}`} hint="Published items linked to a prompt show how its visibility changed.">
          <Select id={`prompt-${id}`} name="prompt_id" defaultValue={item?.prompt_id ?? ""}>
            <option value="">None</option>
            {shown.map((p) => (
              <option key={p.id} value={p.id}>
                {clip(p.text, 80)}
                {p.active ? "" : " (switched off)"}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Where it goes (optional)" htmlFor={`site-${id}`} hint="Leave empty for your own site, or the domain you're pitching.">
          <Input id={`site-${id}`} name="target_site" maxLength={253} defaultValue={item?.target_site ?? ""} placeholder="example.com" />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-[1fr_12rem]">
        <Field label="Published URL (optional)" htmlFor={`url-${id}`}>
          <Input id={`url-${id}`} name="published_url" type="url" maxLength={2000} defaultValue={item?.published_url ?? ""} placeholder="https://" />
        </Field>
        <Field label="Published on" htmlFor={`pub-${id}`} hint="Blank means today, once published.">
          <Input id={`pub-${id}`} name="published_on" type="date" defaultValue={item?.published_on ?? ""} />
        </Field>
      </div>
      <Field label="Notes (optional)" htmlFor={`notes-${id}`}>
        <Textarea id={`notes-${id}`} name="notes" rows={3} maxLength={5000} defaultValue={item?.notes ?? ""} />
      </Field>
      <div>
        <SubmitButton pending="Saving…">{submit}</SubmitButton>
      </div>
    </ActionForm>
  );
}

/** "Did it help?" in one line: the linked prompt's visibility before and after publishing. */
export function ImpactLine({ impact }: { impact: Impact | null }) {
  if (!impact) return null;
  if (!impact.before) return <span className="text-xs text-subtle">No scan before publishing to compare with.</span>;
  if (!impact.after) return <span className="text-xs text-subtle">Was {pct(impact.before.visibility)}. Waiting for a scan after publishing.</span>;
  const change = impact.change ?? 0;
  const up = change > 0.005;
  const down = change < -0.005;
  return (
    <span className={cx("text-xs font-medium", up ? "text-success" : down ? "text-danger" : "text-muted")}>
      {pct(impact.before.visibility)} → {pct(impact.after.visibility)}{" "}
      {up ? `(up ${Math.round(change * 100)} points)` : down ? `(down ${Math.round(-change * 100)} points)` : "(no change)"}
      <span className="font-normal text-subtle">
        {" "}
        · {impact.scansSince} scan{impact.scansSince === 1 ? "" : "s"} since
      </span>
    </span>
  );
}
