"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  CONTENT_STATUSES,
  createContentItem,
  createFact,
  deleteContentCheck,
  deleteContentItem,
  deleteFact,
  reviewContentCheck,
  runFactCheck,
  saveContentCheck,
  setContentStatus,
  setIdeaStatus,
  suggestIdeas,
  trackIdea,
  updateContentItem,
  updateFact,
  type ContentInput,
  type ContentStatus
} from "@sge/geo";
import type { ActionResult } from "@/components/form";
import { field, runAction } from "@/lib/actions";
import { db } from "@/lib/db";
import { currentActor, requireWorkspace } from "@/lib/session";

const base = (slug: string, websiteId: string) => `/w/${slug}/websites/${websiteId}/ai`;
const cost = (usd: number) => (usd < 0.01 ? "under $0.01" : `$${usd.toFixed(2)}`);

async function ctx(slug: string) {
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  return { actor, access };
}

/* ─────────── Prompt ideas ─────────── */

export async function trackIdeaAction(slug: string, websiteId: string, ideaId: string): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    const r = await trackIdea(db(), actor, access, websiteId, ideaId);
    revalidatePath(base(slug, websiteId), "layout");
    return { ok: r.alreadyTracked ? "Already tracked" : "Tracking" };
  });
}

export async function setIdeaStatusAction(slug: string, websiteId: string, ideaId: string, status: "new" | "dismissed"): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    await setIdeaStatus(db(), actor, access, websiteId, ideaId, status);
    revalidatePath(`${base(slug, websiteId)}/ideas`);
    return { ok: status === "dismissed" ? "Dismissed" : "Restored" };
  });
}

export async function suggestIdeasAction(slug: string, websiteId: string, _: ActionResult): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    const r = await suggestIdeas(db(), actor, access, websiteId);
    revalidatePath(`${base(slug, websiteId)}/ideas`);
    return {
      ok: `${r.added ? `Claude added ${r.added} idea${r.added === 1 ? "" : "s"}` : "Claude had nothing new"}${r.skipped ? ` (${r.skipped} already listed or tracked)` : ""}. Cost ${cost(r.costUsd)}.`
    };
  });
}

/* ─────────── Brand facts ─────────── */

const factInput = (data: FormData) => ({ category: field(data, "category"), fact: field(data, "fact"), keywords: field(data, "keywords") });

export async function createFactAction(slug: string, websiteId: string, _: ActionResult, data: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    await createFact(db(), actor, access, websiteId, factInput(data));
    revalidatePath(base(slug, websiteId), "layout");
    return { ok: "Fact added" };
  });
}

export async function updateFactAction(slug: string, websiteId: string, factId: string, _: ActionResult, data: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    await updateFact(db(), actor, access, websiteId, factId, factInput(data));
    revalidatePath(base(slug, websiteId), "layout");
    return { ok: "Fact saved" };
  });
}

export async function deleteFactAction(slug: string, websiteId: string, factId: string): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    await deleteFact(db(), actor, access, websiteId, factId);
    revalidatePath(base(slug, websiteId), "layout");
    return { ok: "Deleted" };
  });
}

export async function runFactCheckAction(slug: string, websiteId: string, scanId: string | null, _: ActionResult): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    const r = await runFactCheck(db(), actor, access, websiteId, scanId);
    revalidatePath(`${base(slug, websiteId)}/facts`);
    return {
      ok: `Checked ${r.statements} statement${r.statements === 1 ? "" : "s"}: ${r.findings ? `${r.findings} contradict${r.findings === 1 ? "s" : ""} your facts` : "nothing contradicts your facts"}. Cost ${cost(r.costUsd)}.`
    };
  });
}

/* ─────────── Content plan ─────────── */

const contentInput = (data: FormData): ContentInput => {
  const out: ContentInput = {};
  for (const k of ["title", "type", "status", "due_date", "prompt_id", "target_site", "notes", "published_url", "published_on", "source"] as const) {
    if (data.has(k)) out[k] = field(data, k);
  }
  return out;
};

export async function createContentItemAction(slug: string, websiteId: string, _: ActionResult, data: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    await createContentItem(db(), actor, access, websiteId, contentInput(data));
    revalidatePath(`${base(slug, websiteId)}/content`, "layout");
    return { ok: "Added to the plan" };
  });
}

/** One-click "Add to plan" from a suggestion. */
export async function addSuggestionAction(slug: string, websiteId: string, input: ContentInput): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    await createContentItem(db(), actor, access, websiteId, { ...input, status: "idea" });
    revalidatePath(`${base(slug, websiteId)}/content`, "layout");
    return { ok: "Added" };
  });
}

export async function updateContentItemAction(slug: string, websiteId: string, itemId: string, _: ActionResult, data: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    await updateContentItem(db(), actor, access, websiteId, itemId, contentInput(data));
    revalidatePath(`${base(slug, websiteId)}/content`, "layout");
    return { ok: "Saved" };
  });
}

export async function setContentStatusAction(slug: string, websiteId: string, itemId: string, _: ActionResult, data: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const status = field(data, "status") as ContentStatus;
    if (!(CONTENT_STATUSES as readonly string[]).includes(status)) return { error: "Pick a status" };
    const { actor, access } = await ctx(slug);
    await setContentStatus(db(), actor, access, websiteId, itemId, status);
    revalidatePath(`${base(slug, websiteId)}/content`, "layout");
    return { ok: "Moved" };
  });
}

export async function deleteContentItemAction(slug: string, websiteId: string, itemId: string, _: ActionResult): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    await deleteContentItem(db(), actor, access, websiteId, itemId);
    revalidatePath(`${base(slug, websiteId)}/content`, "layout");
    redirect(`${base(slug, websiteId)}/content`);
  });
}

/* ─────────── Content check ─────────── */

export async function saveContentCheckAction(slug: string, websiteId: string, _: ActionResult, data: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    const id = await saveContentCheck(db(), actor, access, websiteId, {
      title: field(data, "title"),
      text: field(data, "text"),
      promptId: field(data, "prompt_id") || null,
      targetPrompt: field(data, "target_prompt")
    });
    revalidatePath(`${base(slug, websiteId)}/check`, "layout");
    redirect(`${base(slug, websiteId)}/check/${id}`);
  });
}

export async function deleteContentCheckAction(slug: string, websiteId: string, checkId: string, _: ActionResult): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    await deleteContentCheck(db(), actor, access, websiteId, checkId);
    revalidatePath(`${base(slug, websiteId)}/check`, "layout");
    redirect(`${base(slug, websiteId)}/check`);
  });
}

export async function reviewContentCheckAction(slug: string, websiteId: string, checkId: string, _: ActionResult): Promise<ActionResult> {
  return runAction(async () => {
    const { actor, access } = await ctx(slug);
    const r = await reviewContentCheck(db(), actor, access, websiteId, checkId);
    revalidatePath(`${base(slug, websiteId)}/check/${checkId}`);
    return { ok: `Review added. Cost ${cost(r.costUsd)}.` };
  });
}
