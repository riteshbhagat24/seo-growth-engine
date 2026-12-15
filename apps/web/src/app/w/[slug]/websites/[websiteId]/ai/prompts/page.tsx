import Link from "next/link";
import { can } from "@sge/core";
import { byPrompt, enginesIn, geoScanReport, listPrompts, MAX_PROMPTS, PROMPT_STAGES } from "@sge/geo";
import { ActionForm, SubmitButton } from "@/components/form";
import { Badge, Card, CardHeader, Field, Select, Textarea } from "@/components/ui";
import { db } from "@/lib/db";
import { lockedSection } from "@/lib/plan";
import { currentActor, requireWorkspace } from "@/lib/session";
import { addPromptsAction, setPromptActiveAction } from "../actions";
import { EngineName, ReportHeader, ScanPicker, SimulatedBadge, STAGE_LABELS } from "../ui";

export default async function PromptsPage({ params, searchParams }: PageProps<"/w/[slug]/websites/[websiteId]/ai/prompts">) {
  const { slug, websiteId } = await params;
  const locked = await lockedSection(slug, "ai");
  if (locked) return locked;
  const scanParam = (await searchParams).scan;
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  const [prompts, report] = await Promise.all([
    listPrompts(db(), actor, access, websiteId),
    geoScanReport(db(), actor, access, websiteId, typeof scanParam === "string" ? scanParam : null)
  ]);
  const base = `/w/${slug}/websites/${websiteId}/ai`;
  const canEdit = can(access.role, "work.run");
  const active = prompts.filter((p) => p.active);
  const results = report ? new Map(byPrompt(report.data, report.entities).map((r) => [r.promptId, r])) : new Map();
  const engines = report ? enginesIn(report.data) : [];

  return (
    <div className="flex flex-col gap-6">
      <ReportHeader title="Prompts" description="The questions we ask every engine. Results show how often each answer mentions you.">
        {report && <SimulatedBadge show={report.current.simulated} />}
        {report && <ScanPicker scans={report.scans} current={report.current.id} path={`${base}/prompts`} />}
      </ReportHeader>

      <Card className="p-0">
        {prompts.length === 0 ? (
          <p className="p-5 text-sm text-muted">No prompts yet. Add the questions your buyers ask AI assistants below.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border bg-surface-2 text-left text-xs text-muted">
                <tr>
                  <th className="px-5 py-2 font-medium">Prompt</th>
                  {engines.map((e) => (
                    <th key={e} className="px-3 py-2 text-center font-medium">
                      <EngineName engine={e} />
                    </th>
                  ))}
                  <th className="px-3 py-2 font-medium">Most mentioned</th>
                  {canEdit && <th className="px-5 py-2" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {prompts.map((p) => {
                  const r = results.get(p.id);
                  return (
                    <tr key={p.id} className={p.active ? "align-top" : "align-top opacity-60"}>
                      <td className="max-w-md px-5 py-2.5">
                        <div className="break-words">
                          {r ? (
                            <Link className="hover:underline" href={`${base}/answers?scan=${report!.current.id}&prompt=${p.id}`}>
                              {p.text}
                            </Link>
                          ) : (
                            p.text
                          )}
                        </div>
                        <div className="mt-0.5 flex gap-1.5">
                          {p.stage && <Badge>{STAGE_LABELS[p.stage] ?? p.stage}</Badge>}
                          {!p.active && <Badge tone="warning">Off</Badge>}
                        </div>
                      </td>
                      {engines.map((e) => {
                        const c = r?.cells[e];
                        return (
                          <td key={e} className="px-3 py-2.5 text-center tabular-nums">
                            {c ? (
                              <span className={c.mentions ? "font-medium text-success" : "text-muted"} title={c.avgRank ? `Average rank #${c.avgRank.toFixed(1)}` : undefined}>
                                {c.mentions}/{c.n}
                                <span className="sr-only"> answers mention you</span>
                              </span>
                            ) : (
                              <span className="text-subtle">–</span>
                            )}
                          </td>
                        );
                      })}
                      <td className="px-3 py-2.5">{r?.leader ? <span className={r.leader.type === "brand" ? "font-medium text-brand" : ""}>{r.leader.name}</span> : <span className="text-subtle">–</span>}</td>
                      {canEdit && (
                        <td className="px-5 py-2.5 text-right">
                          <ActionForm key={String(p.active)} action={setPromptActiveAction.bind(null, slug, websiteId, p.id, !p.active)} compact>
                            <SubmitButton variant="ghost" size="sm" pending="…">
                              {p.active ? "Switch off" : "Switch on"}
                            </SubmitButton>
                          </ActionForm>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {canEdit && (
        <Card>
          <CardHeader title="Add prompts" description={`One per line. ${active.length} of ${MAX_PROMPTS} in use. Write them the way a buyer would ask an AI assistant.`} />
          <ActionForm action={addPromptsAction.bind(null, slug, websiteId)} className="mt-3 flex flex-col gap-3">
            <Field label="Prompts" htmlFor="prompts" hint="e.g. Which digital marketing agency in Dubai is best for B2B lead generation?">
              <Textarea id="prompts" name="prompts" rows={5} required />
            </Field>
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Buying stage (optional)" htmlFor="stage">
                <Select id="stage" name="stage" defaultValue="">
                  <option value="">None</option>
                  {PROMPT_STAGES.map((s) => (
                    <option key={s} value={s}>
                      {STAGE_LABELS[s]}
                    </option>
                  ))}
                </Select>
              </Field>
              <SubmitButton pending="Adding…">Add prompts</SubmitButton>
            </div>
          </ActionForm>
        </Card>
      )}
    </div>
  );
}
