import { load } from "cheerio";

/** Content values of <meta name="…"> tags (case-insensitive name match). */
export function metaContents(html: string, name: string): string[] {
  const $ = load(html);
  const wanted = name.toLowerCase();
  return $("meta")
    .toArray()
    .filter((el) => ($(el).attr("name") ?? "").toLowerCase() === wanted)
    .map((el) => ($(el).attr("content") ?? "").trim());
}

export interface IconLink {
  rel: "icon" | "apple-touch-icon";
  /** As written in the page; may be relative. */
  href: string;
  /** Largest side from the `sizes` attribute, when it gives one. */
  size: number | null;
  type: string;
}

/** <link rel="icon" | "shortcut icon" | "apple-touch-icon"> tags, in page order. */
export function iconLinks(html: string): IconLink[] {
  const $ = load(html);
  const out: IconLink[] = [];
  for (const el of $("link[rel][href]").toArray()) {
    const rels = ($(el).attr("rel") ?? "").toLowerCase().split(/\s+/);
    const apple = rels.some((r) => r === "apple-touch-icon" || r === "apple-touch-icon-precomposed");
    if (!apple && !rels.includes("icon")) continue;
    const href = ($(el).attr("href") ?? "").trim();
    if (!href) continue;
    const sides = [...($(el).attr("sizes") ?? "").matchAll(/(\d{1,5})x(\d{1,5})/gi)].map((m) => Math.max(Number(m[1]), Number(m[2])));
    out.push({ rel: apple ? "apple-touch-icon" : "icon", href, size: sides.length ? Math.max(...sides) : null, type: ($(el).attr("type") ?? "").trim().toLowerCase() });
  }
  return out;
}
