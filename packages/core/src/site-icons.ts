import { and, eq, schema, type Db } from "@sge/db";
import { iconLinks, safeFetch, type SafeFetchResult } from "@sge/crawler";
import { assertId, inWorkspace, type Actor, type WorkspaceAccess } from "./context";
import { AppError } from "./errors";

const { websites, websiteIcons } = schema;

/** Larger files are skipped: a logo for a 44 px square never needs more. */
export const ICON_MAX_BYTES = 256 * 1024;
/** A stored logo is fetched again after this long. */
export const ICON_FRESH_MS = 30 * 24 * 3_600_000;
/** A website with no logo is looked at again after this long. */
export const ICON_RETRY_MS = 24 * 3_600_000;
const MAX_LINKED = 3;

/* ─────────────────────────────── Pure helpers ───────────────────────────── */

/**
 * The image type, read from the file's own first bytes. null for anything else (an HTML error page
 * served as an icon, SVG, …), so only real bitmap images are ever stored or served.
 */
export function sniffImageType(b: Buffer): string | null {
  if (b.length < 12) return null;
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  const head = b.subarray(0, 6).toString("latin1");
  if (head === "GIF87a" || head === "GIF89a") return "image/gif";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  if (b.readUInt16LE(0) === 0 && b.readUInt16LE(2) === 1 && b.readUInt16LE(4) >= 1 && b.readUInt16LE(4) <= 64) return "image/x-icon";
  return null;
}

/**
 * Icon URLs to try for a page, best first: sizes near 180 px (sharp in a small square, still a small file),
 * then very large ones, then small ones, and /favicon.ico last. SVG is skipped (see sniffImageType).
 */
export function iconCandidates(html: string, pageUrl: string): string[] {
  const linked: { url: string; band: number; distance: number; order: number }[] = [];
  for (const [order, l] of iconLinks(html).entries()) {
    let u: URL;
    try {
      u = new URL(l.href, pageUrl);
    } catch {
      continue;
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") continue;
    if (l.type === "image/svg+xml" || /\.svgz?$/i.test(u.pathname)) continue;
    const size = l.size ?? (l.rel === "apple-touch-icon" ? 180 : 32);
    linked.push({ url: u.toString(), band: size >= 64 && size <= 512 ? 0 : size > 512 ? 1 : 2, distance: Math.abs(size - 180), order });
  }
  linked.sort((a, b) => a.band - b.band || a.distance - b.distance || a.order - b.order);
  const urls = linked.map((l) => l.url).slice(0, MAX_LINKED);
  urls.push(new URL("/favicon.ico", pageUrl).toString());
  return [...new Set(urls)];
}

/* ──────────────────────────────── Network ───────────────────────────────── */

export interface IconDeps {
  fetchPage: (url: string) => Promise<SafeFetchResult>;
  fetchImage: (url: string) => Promise<SafeFetchResult>;
}

/** Both go through safeFetch: an icon link can point anywhere, so it gets the same SSRF protection as a crawl. */
export const defaultIconDeps: IconDeps = {
  fetchPage: (url) => safeFetch(url, { timeoutMs: 8_000, maxBytes: 1024 * 1024 }),
  fetchImage: (url) =>
    safeFetch(url, {
      timeoutMs: 5_000,
      maxBytes: ICON_MAX_BYTES,
      binary: true,
      contentTypes: ["image/", "application/octet-stream"],
      headers: { accept: "image/png,image/*;q=0.9,*/*;q=0.5" }
    })
};

export interface WebsiteIcon {
  contentType: string;
  data: Buffer;
}

/** Network only (no database): the site's icon, or null when it has none we can use. */
export async function fetchSiteIcon(siteUrl: string, deps: IconDeps = defaultIconDeps): Promise<(WebsiteIcon & { sourceUrl: string }) | null> {
  let candidates: string[] = [];
  try {
    const page = await deps.fetchPage(siteUrl);
    if (page.status === 200) candidates = iconCandidates(page.body, page.url);
  } catch {
    // The homepage may block bots or be too large; /favicon.ico is still worth a try.
  }
  if (candidates.length === 0) candidates = [new URL("/favicon.ico", siteUrl).toString()];
  for (const url of candidates) {
    try {
      const res = await deps.fetchImage(url);
      if (res.status !== 200 || !res.bytes) continue;
      const contentType = sniffImageType(res.bytes);
      if (contentType) return { contentType, data: res.bytes, sourceUrl: res.url };
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

/* ──────────────────────────────── Service ───────────────────────────────── */

/**
 * The website's logo, for any member who can see the website. Served from the stored copy; fetched from
 * the site the first time, again after 30 days, and a day after finding none. null when it has none.
 */
export async function getWebsiteIcon(db: Db, actor: Actor, access: WorkspaceAccess, websiteId: string, deps: IconDeps = defaultIconDeps): Promise<WebsiteIcon | null> {
  assertId(websiteId, "Website");
  const { site, row } = await inWorkspace(db, actor, access, async (tx) => {
    const [site] = await tx
      .select({ url: websites.url })
      .from(websites)
      .where(and(eq(websites.id, websiteId), eq(websites.organizationId, access.workspace.id)));
    if (!site) throw new AppError("not_found", "Website not found");
    const [row] = await tx.select().from(websiteIcons).where(eq(websiteIcons.websiteId, websiteId));
    return { site, row: row ?? null };
  });
  const stored: WebsiteIcon | null = row?.data && row.contentType ? { contentType: row.contentType, data: row.data } : null;
  if (row && Date.now() - row.checkedAt.getTime() < (stored ? ICON_FRESH_MS : ICON_RETRY_MS)) return stored;

  // The network check runs outside any transaction.
  const fetched = await fetchSiteIcon(site.url, deps);
  // A site that is down today keeps the logo it had.
  const next: WebsiteIcon | null = fetched ? { contentType: fetched.contentType, data: fetched.data } : stored;
  const values = { contentType: next?.contentType ?? null, data: next?.data ?? null, sourceUrl: fetched?.sourceUrl ?? row?.sourceUrl ?? null, checkedAt: new Date() };
  await inWorkspace(db, actor, access, (tx) =>
    tx
      .insert(websiteIcons)
      .values({ websiteId, organizationId: access.workspace.id, ...values })
      .onConflictDoUpdate({ target: websiteIcons.websiteId, set: values })
  );
  return next;
}
