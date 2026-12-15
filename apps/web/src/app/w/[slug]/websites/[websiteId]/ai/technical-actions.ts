"use server";

import { revalidatePath } from "next/cache";
import { deleteCrawlerUpload, saveCrawlerUpload } from "@sge/geo";
import type { ActionResult } from "@/components/form";
import { runAction } from "@/lib/actions";
import { db } from "@/lib/db";
import { currentActor, requireWorkspace } from "@/lib/session";

const path = (slug: string, websiteId: string) => `/w/${slug}/websites/${websiteId}/ai/crawlers`;

/** Saves the totals the browser worked out from an access log. The log itself never reaches the server. */
export async function saveCrawlerLogAction(
  slug: string,
  websiteId: string,
  input: { name: string; simulated: boolean; summary: unknown }
): Promise<{ id?: string; error?: string }> {
  let id: string | undefined;
  const r = await runAction(async () => {
    const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
    ({ id } = await saveCrawlerUpload(db(), actor, access, websiteId, input));
    revalidatePath(path(slug, websiteId));
    return { ok: "Saved." };
  });
  return r?.error ? { error: r.error } : { id };
}

export async function deleteCrawlerLogAction(slug: string, websiteId: string, uploadId: string, _: ActionResult): Promise<ActionResult> {
  return runAction(async () => {
    const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
    await deleteCrawlerUpload(db(), actor, access, websiteId, uploadId);
    revalidatePath(path(slug, websiteId));
    return { ok: "Log deleted." };
  });
}
