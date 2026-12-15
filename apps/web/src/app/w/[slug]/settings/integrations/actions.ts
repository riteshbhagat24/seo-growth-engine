"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { disconnectGoogle, removeApiKey, setApiKey } from "@sge/core";
import { setMonthlyBudget } from "@sge/geo";
import type { ActionResult } from "@/components/form";
import { field, runAction } from "@/lib/actions";
import { db } from "@/lib/db";
import { currentActor, requireWorkspace } from "@/lib/session";

export async function savePsiKeyAction(slug: string, _: ActionResult, data: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
    await setApiKey(db(), actor, access, "psi", field(data, "key"));
    redirect(`/w/${slug}/settings/integrations?saved=psi`);
  });
}

export async function removePsiKeyAction(slug: string, _: ActionResult): Promise<ActionResult> {
  return runAction(async () => {
    const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
    await removeApiKey(db(), actor, access, "psi");
    redirect(`/w/${slug}/settings/integrations?removed=psi`);
  });
}

export async function disconnectGoogleAction(slug: string, _: ActionResult): Promise<ActionResult> {
  return runAction(async () => {
    const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
    await disconnectGoogle(db(), actor, access);
    redirect(`/w/${slug}/settings/integrations?google=disconnected`);
  });
}

const ENGINE_PROVIDERS = ["openai", "anthropic", "gemini", "perplexity"] as const;
type EngineProvider = (typeof ENGINE_PROVIDERS)[number];
const isEngineProvider = (v: string): v is EngineProvider => (ENGINE_PROVIDERS as readonly string[]).includes(v);

export async function saveEngineKeyAction(slug: string, provider: string, _: ActionResult, data: FormData): Promise<ActionResult> {
  return runAction(async () => {
    if (!isEngineProvider(provider)) return { error: "Unknown provider" };
    const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
    await setApiKey(db(), actor, access, provider, field(data, "key"));
    redirect(`/w/${slug}/settings/integrations?saved=${provider}#ai-engines`);
  });
}

export async function removeEngineKeyAction(slug: string, provider: string, _: ActionResult): Promise<ActionResult> {
  return runAction(async () => {
    if (!isEngineProvider(provider)) return { error: "Unknown provider" };
    const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
    await removeApiKey(db(), actor, access, provider);
    redirect(`/w/${slug}/settings/integrations?removed=${provider}#ai-engines`);
  });
}

export async function saveAiBudgetAction(slug: string, _: ActionResult, data: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
    const value = Number(field(data, "budget"));
    if (!Number.isFinite(value)) return { error: "Enter an amount in US dollars" };
    await setMonthlyBudget(db(), actor, access, value);
    // The cap is shown on every website's AI visibility pages too.
    revalidatePath(`/w/${slug}`, "layout");
    return { ok: `Monthly cap set to $${value.toFixed(2)}` };
  });
}
