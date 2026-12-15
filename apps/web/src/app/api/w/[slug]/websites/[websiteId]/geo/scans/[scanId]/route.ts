import { connection } from "next/server";
import { AppError, isUuidLike, resolveWorkspace } from "@sge/core";
import { scanProgress } from "@sge/geo";
import { db } from "@/lib/db";
import { processAfterResponse } from "@/lib/jobs";
import { currentActor, getSession } from "@/lib/session";

export const maxDuration = 60;

/** Live scan progress for the Scans page; also nudges processing on serverless hosts. */
export async function GET(_req: Request, ctx: RouteContext<"/api/w/[slug]/websites/[websiteId]/geo/scans/[scanId]">) {
  await connection();
  const { slug, websiteId, scanId } = await ctx.params;
  const session = await getSession();
  if (!session) return Response.json({ error: "unauthorised" }, { status: 401 });
  if (!isUuidLike(websiteId) || !isUuidLike(scanId)) return Response.json({ error: "not_found" }, { status: 404 });
  const access = await resolveWorkspace(db(), session.user.id, slug);
  if (!access) return Response.json({ error: "not_found" }, { status: 404 });
  try {
    const p = await scanProgress(db(), await currentActor(), access, websiteId, scanId);
    if (p.status === "running") processAfterResponse(access.workspace.id);
    return Response.json(p);
  } catch (e) {
    if (e instanceof AppError) return Response.json({ error: e.code }, { status: e.status });
    throw e;
  }
}
