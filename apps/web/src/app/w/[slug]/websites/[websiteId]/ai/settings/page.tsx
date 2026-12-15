import Link from "next/link";
import { can } from "@sge/core";
import { CLAUDE_MODELS, geoHome, nextScheduledScan } from "@sge/geo";
import { ActionForm, SubmitButton } from "@/components/form";
import { Alert, Badge, Card, CardHeader, Field, Input, Select } from "@/components/ui";
import { db } from "@/lib/db";
import { lockedSection } from "@/lib/plan";
import { currentActor, requireWorkspace } from "@/lib/session";
import { saveSettingsAction } from "../actions";
import { EngineName, scanDate, usd } from "../ui";

const MODEL_LABELS: Record<string, string> = {
  "claude-sonnet-5-5": "Claude Sonnet 5.5 (default)",
  "claude-opus-5-5": "Claude Opus 5.5 (about 2× the cost)"
};

export default async function AiSettingsPage({ params }: PageProps<"/w/[slug]/websites/[websiteId]/ai/settings">) {
  const { slug, websiteId } = await params;
  const locked = await lockedSection(slug, "ai");
  if (locked) return locked;
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  const [home, nextRun] = await Promise.all([geoHome(db(), actor, access, websiteId), nextScheduledScan(db(), actor, access, websiteId)]);
  const s = home.settings;
  const manage = can(access.role, "websites.manage");
  const integrations = `/w/${slug}/settings/integrations`;
  const missingKeys = home.engines.filter((e) => e.chosen && !e.connected);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Card>
        <CardHeader title="What to track" description="The brand we look for in AI answers, and how scans run for this website." />
        {!manage && <Alert tone="info">Only owners, admins and managers can change these settings.</Alert>}
        <ActionForm action={saveSettingsAction.bind(null, slug, websiteId)} className="mt-4 flex flex-col gap-4">
          <fieldset disabled={!manage} className="contents">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Brand name" htmlFor="brand_name" hint="As people write it, e.g. Futuready Media">
                <Input id="brand_name" name="brand_name" required maxLength={80} defaultValue={s?.brand_name ?? home.website.name} />
              </Field>
              <Field label="Other names (optional)" htmlFor="brand_aliases" hint="Comma-separated: short names, old names, product names">
                <Input id="brand_aliases" name="brand_aliases" defaultValue={s?.brand_aliases.join(", ") ?? ""} />
              </Field>
              <Field label="Category" htmlFor="category" hint="What buyers ask about, e.g. digital marketing agencies in Dubai">
                <Input id="category" name="category" maxLength={120} defaultValue={s?.category ?? ""} />
              </Field>
              <Field label="Country (optional)" htmlFor="country" hint="For location-aware answers: a name or two-letter code, e.g. India or IN">
                <Input id="country" name="country" maxLength={2} className="uppercase" defaultValue={s?.country ?? ""} />
              </Field>
            </div>

            <fieldset>
              <legend className="text-sm font-medium">Engines to ask</legend>
              <p className="text-xs text-muted">Each engine uses your workspace&apos;s own API key. Answers from the API can differ from the consumer apps.</p>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {home.engines.map((e) => (
                  <label key={e.engine} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                    <span className="flex items-center gap-2">
                      <input type="checkbox" name="engines" value={e.engine} defaultChecked={e.chosen} className="size-4 accent-[var(--color-brand)]" />
                      <EngineName engine={e.engine} />
                      <span className="text-xs text-subtle">{e.provider}</span>
                    </span>
                    {e.connected ? <Badge tone="success">Key added</Badge> : <Badge tone="warning">No key</Badge>}
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Answers per prompt" htmlFor="runs_per_prompt" hint="AI answers vary; more runs give steadier numbers">
                <Select id="runs_per_prompt" name="runs_per_prompt" defaultValue={String(s?.runs_per_prompt ?? 2)}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Automatic scans" htmlFor="schedule" hint={nextRun ? `Next: ${scanDate(nextRun)} (IST)` : "Runs in the background"}>
                <Select id="schedule" name="schedule" defaultValue={s?.schedule ?? "off"}>
                  <option value="off">Off</option>
                  <option value="weekly">Weekly</option>
                  <option value="daily">Daily</option>
                </Select>
              </Field>
              <Field label="Claude model" htmlFor="claude_model" hint="Model the Claude engine answers with">
                <Select id="claude_model" name="claude_model" defaultValue={s?.claude_model ?? CLAUDE_MODELS[0]}>
                  {CLAUDE_MODELS.map((m) => (
                    <option key={m} value={m}>
                      {MODEL_LABELS[m] ?? m}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Scoring" htmlFor="scoring" hint="How answers are read for mentions, rank and tone">
                <Select id="scoring" name="scoring" defaultValue={s?.scoring ?? "auto"}>
                  <option value="auto">Claude Haiku when an Anthropic key is added</option>
                  <option value="rules">Word rules only (free)</option>
                </Select>
              </Field>
              <Field label="Data" htmlFor="mode" hint="Simulated answers are made up, free, and labelled everywhere">
                <Select id="mode" name="mode" defaultValue={s?.mode ?? "live"}>
                  <option value="live">Live: ask the real engines</option>
                  <option value="simulated">Simulated: try it without keys</option>
                </Select>
              </Field>
            </div>
          </fieldset>
          {manage && (
            <div>
              <SubmitButton pending="Saving…">{s ? "Save settings" : "Start tracking"}</SubmitButton>
            </div>
          )}
        </ActionForm>
      </Card>

      <div className="flex flex-col gap-6">
        <Card>
          <CardHeader title="Monthly spending cap" description="For this whole workspace. Scans stop when it is reached." />
          <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="text-muted">Spent this month</dt>
              <dd className="text-xl font-semibold tabular-nums">{usd(home.budget.spentUsd)}</dd>
            </div>
            <div>
              <dt className="text-muted">Cap</dt>
              <dd className="text-xl font-semibold tabular-nums">{usd(home.budget.budgetUsd)}</dd>
            </div>
          </dl>
          <p className="mt-3 text-xs text-muted">
            Costs are estimated from each provider&apos;s list prices (Perplexity reports its own). Change the cap under{" "}
            <Link href={integrations} className="underline">
              Settings → Integrations
            </Link>
            .
          </p>
        </Card>
        <Card>
          <CardHeader title="API keys" />
          {missingKeys.length ? (
            <p className="mt-2 text-sm text-muted">
              {missingKeys.map((e) => e.label).join(", ")} {missingKeys.length === 1 ? "has" : "have"} no key yet, so live scans skip{" "}
              {missingKeys.length === 1 ? "it" : "them"}. Add keys under{" "}
              <Link href={integrations} className="underline">
                Settings → Integrations
              </Link>
              .
            </p>
          ) : (
            <p className="mt-2 text-sm text-muted">Every chosen engine has a key.</p>
          )}
          <p className="mt-2 text-xs text-subtle">
            Claude answers use the server-side fallback: if Anthropic&apos;s safety check declines a question, another Claude model answers it and the answer
            records which model replied.
          </p>
        </Card>
      </div>
    </div>
  );
}
