"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  ALERT_RULES,
  ALERT_TYPES,
  CLAUDE_MODELS,
  ENGINE_IDS,
  addCompetitor,
  addPrompts,
  cancelScan,
  markAlertsRead,
  recheckAlerts,
  saveAlertRules,
  saveGeoSettings,
  setCompetitorActive,
  setPromptActive,
  startScan
} from "@sge/geo";
import type { ActionResult } from "@/components/form";
import { field, runAction } from "@/lib/actions";
import { db } from "@/lib/db";
import { processAfterResponse } from "@/lib/jobs";
import { currentActor, requireWorkspace } from "@/lib/session";

const base = (slug: string, websiteId: string) => `/w/${slug}/websites/${websiteId}/ai`;

async function ctx(slug: string) {
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  return { actor, access };
}

export async function saveSettingsAction(slug: string, websiteId: string, _: ActionResult, data: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    const engines = data.getAll("engines").map(String).filter((e) => (ENGINE_IDS as readonly string[]).includes(e));
    const model = field(data, "claude_model");
    await saveGeoSettings(db(), actor, access, websiteId, {
      brandName: field(data, "brand_name"),
      brandAliases: field(data, "brand_aliases").split(/[,\n]/),
      category: field(data, "category"),
      country: field(data, "country"),
      engines: engines as never,
      runsPerPrompt: Number(field(data, "runs_per_prompt") || 2),
      schedule: field(data, "schedule") as "off",
      mode: field(data, "mode") === "simulated" ? "simulated" : "live",
      claudeModel: ((CLAUDE_MODELS as readonly string[]).includes(model) ? model : CLAUDE_MODELS[0]) as (typeof CLAUDE_MODELS)[number],
      scoring: field(data, "scoring") === "rules" ? "rules" : "auto"
    });
    revalidatePath(base(slug, websiteId), "layout");
    return { ok: "Settings saved" };
  });
}

export async function addPromptsAction(slug: string, websiteId: string, _: ActionResult, data: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    const n = await addPrompts(db(), actor, access, websiteId, field(data, "prompts"), field(data, "stage") || null);
    revalidatePath(base(slug, websiteId), "layout");
    return { ok: n ? `Added ${n} prompt${n === 1 ? "" : "s"}` : "Those prompts are already tracked" };
  });
}

export async function setPromptActiveAction(slug: string, websiteId: string, promptId: string, active: boolean): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    await setPromptActive(db(), actor, access, websiteId, promptId, active);
    revalidatePath(base(slug, websiteId), "layout");
    return { ok: active ? "Switched on" : "Switched off" };
  });
}

export async function addCompetitorAction(slug: string, websiteId: string, _: ActionResult, data: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    await addCompetitor(db(), actor, access, websiteId, { name: field(data, "name"), aliases: field(data, "aliases"), domain: field(data, "domain") });
    revalidatePath(base(slug, websiteId), "layout");
    return { ok: "Competitor added" };
  });
}

export async function setCompetitorActiveAction(slug: string, websiteId: string, competitorId: string, active: boolean): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    await setCompetitorActive(db(), actor, access, websiteId, competitorId, active);
    revalidatePath(base(slug, websiteId), "layout");
    return { ok: active ? "Tracking again" : "Stopped tracking" };
  });
}

export async function startScanAction(slug: string, websiteId: string, _: ActionResult): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    await startScan(db(), actor, access, websiteId);
    processAfterResponse(access.workspace.id);
    revalidatePath(base(slug, websiteId), "layout");
    redirect(`${base(slug, websiteId)}/scans`);
  });
}

export async function cancelScanAction(slug: string, websiteId: string, scanId: string): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    await cancelScan(db(), actor, access, websiteId, scanId);
    revalidatePath(base(slug, websiteId), "layout");
    return { ok: "Scan stopped" };
  });
}

export async function markAlertReadAction(slug: string, websiteId: string, alertId: string, read: boolean): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    await markAlertsRead(db(), actor, access, websiteId, [alertId], read);
    revalidatePath(base(slug, websiteId), "layout");
    return { ok: read ? "Marked read" : "Marked unread" };
  });
}

export async function markAllAlertsReadAction(slug: string, websiteId: string): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    const n = await markAlertsRead(db(), actor, access, websiteId, null, true);
    revalidatePath(base(slug, websiteId), "layout");
    return { ok: n ? `Marked ${n} alert${n === 1 ? "" : "s"} read` : "Nothing unread" };
  });
}

export async function saveAlertRulesAction(slug: string, websiteId: string, _: ActionResult, data: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    await saveAlertRules(
      db(),
      actor,
      access,
      websiteId,
      ALERT_TYPES.map((type) => {
        const raw = field(data, `threshold_${type}`).trim();
        return {
          type,
          enabled: data.get(`enabled_${type}`) === "on",
          threshold: ALERT_RULES[type].threshold === null ? null : raw === "" ? null : Number(raw)
        };
      })
    );
    revalidatePath(base(slug, websiteId), "layout");
    return { ok: "Alert rules saved. They apply from the next scan; use Check latest scan to apply them now." };
  });
}

export async function recheckAlertsAction(slug: string, websiteId: string): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    const n = await recheckAlerts(db(), actor, access, websiteId);
    revalidatePath(base(slug, websiteId), "layout");
    return { ok: n ? `${n} new alert${n === 1 ? "" : "s"}` : "Checked: nothing new" };
  });
}

