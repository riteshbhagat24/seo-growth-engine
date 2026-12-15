import { connection } from "next/server";
import { AppError, getWebsiteIcon, isUuidLike, resolveWorkspace } from "@sge/core";
import { db } from "@/lib/db";
import { currentActor, getSession } from "@/lib/session";

// A first fetch reads the homepage and tries up to four icon files, each with its own time limit.
export const maxDuration = 45;

/**
 * The website's own logo, from the stored copy (fetched from the site when missing or old).
 * These are third-party bytes: typed from their own contents, never sniffed, and sandboxed if opened directly.
 */
export async function GET(_req: Request, ctx: RouteContext<"/api/w/[slug]/websites/[websiteId]/icon">) {
  await connection();
  const { slug, websiteId } = await ctx.params;
  const session = await getSession();
  if (!session) return new Response("Sign in first", { status: 401, headers: { "cache-control": "no-store" } });
  if (!isUuidLike(websiteId)) return new Response("Not found", { status: 404 });
  const access = await resolveWorkspace(db(), session.user.id, slug);
  if (!access) return new Response("Not found", { status: 404 });
  try {
    const icon = await getWebsiteIcon(db(), await currentActor(), access, websiteId);
    const safe = { "x-content-type-options": "nosniff", "content-security-policy": "sandbox; default-src 'none'" };
    // No logo: the page keeps the initial letter, and the browser asks again in an hour.
    if (!icon) return new Response(null, { status: 404, headers: { ...safe, "cache-control": "private, max-age=3600" } });
    return new Response(new Uint8Array(icon.data), {
      headers: { ...safe, "content-type": icon.contentType, "cache-control": "private, max-age=86400, stale-while-revalidate=604800" }
    });
  } catch (e) {
    if (e instanceof AppError) return new Response(e.message, { status: e.status });
    throw e;
  }
}
