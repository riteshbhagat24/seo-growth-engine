/** Small pure helpers shared by the engines, the scorer and the metrics. */

export interface Citation {
  url: string;
  title: string;
  /** Set when the URL is a redirect and the real site is known some other way (Gemini). */
  domain?: string;
  kind: "cited" | "source";
}

const TRACKING = /^utm_|^(ref|ref_src|gclid|fbclid|msclkid)$/i;

/** Drop tracking parameters and fragments so the same page counts once. */
export function normalizeUrl(raw: string): string {
  try {
    const url = new URL(raw);
    for (const key of [...url.searchParams.keys()]) if (TRACKING.test(key)) url.searchParams.delete(key);
    url.hash = "";
    return url.toString();
  } catch {
    return String(raw ?? "").trim();
  }
}

export function domainOf(raw: string): string {
  try {
    return new URL(raw).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** "https://www.Example.com/x" or "example.com" -> "example.com". */
export function cleanDomain(input: string | null | undefined): string {
  const value = String(input ?? "").trim().toLowerCase();
  if (!value) return "";
  return domainOf(/^[a-z]+:\/\//.test(value) ? value : `https://${value}`);
}

export const looksLikeDomain = (text: string) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(String(text ?? "").trim());

/** True when `domain` is `owner` or a subdomain of it. */
export function domainMatches(domain: string, owner: string | null | undefined): boolean {
  if (!domain || !owner) return false;
  return domain === owner || domain.endsWith(`.${owner}`);
}

export function dedupe(list: readonly unknown[]): string[] {
  return [...new Set(list.map((s) => String(s ?? "").trim()).filter(Boolean))];
}

/** Cited links first, then pages the engine read but did not cite. */
export function mergeCitations(cited: { url: string; title?: string }[], sources: { url: string; title?: string }[]): Citation[] {
  const out = new Map<string, Citation>();
  for (const c of cited) {
    const url = normalizeUrl(c.url);
    if (url && !out.has(url)) out.set(url, { url, title: c.title ?? "", kind: "cited" });
  }
  for (const s of sources) {
    const url = normalizeUrl(s.url);
    if (url && !out.has(url)) out.set(url, { url, title: s.title ?? "", kind: "source" });
  }
  return [...out.values()];
}

export function hashString(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Deterministic random numbers in [0, 1) for a given seed. */
export function seededRandom(seed: string): () => number {
  let a = hashString(seed);
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
export const ratio = (a: number, b: number): number | null => (b ? a / b : null);

/** Rounds halves away from zero, so a fall of 37.5 points reads 38 like a rise would (Math.round gives −37). */
export const roundAway = (x: number): number => Math.sign(x) * Math.round(Math.abs(x)) || 0;
export const mean = (list: number[]): number | null => (list.length ? list.reduce((s, x) => s + x, 0) / list.length : null);

/** "a, b\nc" or ["a", "b"] -> ["a", "b", "c"], trimmed and unique. */
export function splitList(value: string | readonly string[] | null | undefined): string[] {
  if (Array.isArray(value)) return dedupe(value);
  return dedupe(String(value ?? "").split(/[,\n]/));
}

let countryNames: Map<string, string> | null = null;

/** "India", "in" or "IN" → "IN". Names come from the runtime's ICU data; anything unknown is returned trimmed, for validation to reject. */
export function countryCode(value: string): string {
  const v = value.trim();
  if (/^[a-z]{2}$/i.test(v)) return v.toUpperCase();
  if (!countryNames) {
    countryNames = new Map();
    const names = new Intl.DisplayNames(["en"], { type: "region" });
    for (let a = 65; a <= 90; a++)
      for (let b = 65; b <= 90; b++) {
        const code = String.fromCharCode(a, b);
        const name = names.of(code);
        if (name && name !== code) countryNames.set(name.toLowerCase(), code);
      }
    for (const [alias, code] of [["usa", "US"], ["uk", "GB"], ["uae", "AE"], ["america", "US"], ["england", "GB"]] as const) countryNames.set(alias, code);
  }
  return countryNames.get(v.toLowerCase().replace(/\s+/g, " ")) ?? v;
}

/** Removes every `<open>…</close>` span with a linear scan (no regex backtracking on untrusted text). */
export function stripTagged(text: string, open: string, close: string): string {
  let out = "";
  let i = 0;
  for (;;) {
    const start = text.indexOf(open, i);
    if (start === -1) return out + text.slice(i);
    out += text.slice(i, start);
    const end = text.indexOf(close, start + open.length);
    if (end === -1) return out;
    i = end + close.length;
  }
}

/** An average rank as the pages show it: #2, #2.5. */
export const rankLabel = (x: number): string => `#${x.toFixed(1).replace(/\.0$/, "")}`;

