import { connection } from "next/server";
import { AppError, isUuidLike, resolveWorkspace } from "@sge/core";
import { answersCsv } from "@sge/geo";
import { db } from "@/lib/db";
import { currentActor, getSession } from "@/lib/session";

/** Download every answer of a scan, with mentions, ranks and citations, as CSV. */
export async function GET(_req: Request, ctx: RouteContext<"/api/w/[slug]/websites/[websiteId]/geo/scans/[scanId]/csv">) {
  await connection();
  const { slug, websiteId, scanId } = await ctx.params;
  const session = await getSession();
  if (!session) return new Response("Sign in first", { status: 401 });
  if (!isUuidLike(websiteId) || !isUuidLike(scanId)) return new Response("Not found", { status: 404 });
  const access = await resolveWorkspace(db(), session.user.id, slug);
  if (!access) return new Response("Not found", { status: 404 });
  try {
    const csv = await answersCsv(db(), await currentActor(), access, websiteId, scanId);
    return new Response(`﻿${csv}`, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="ai-visibility-${scanId.slice(0, 8)}.csv"`,
        "cache-control": "no-store"
      }
    });
  } catch (e) {
    if (e instanceof AppError) return new Response(e.message, { status: e.status });
    throw e;
  }
}
