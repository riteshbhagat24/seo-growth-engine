/**
 * Listing discovery. When a person reports a manual submission without the listing's URL, the verifier
 * looks for the listing at the profile URLs the destination uses, built from the business name and the
 * website's domain, so the person is not asked for it. A candidate only counts once the crawler finds a
 * link to the website on it (see verifySubmissionJob), so a same-named profile of someone else never matches.
 */

/**
 * Profile URL patterns of known destinations, keyed by destination domain (without www).
 * {slug} is a form of the business name (see nameSlugs); {domain} is the website's domain.
 * A source can set its own in `api_config.profile_urls`, which replaces these.
 */
export const PROFILE_URLS: Record<string, string[]> = {
  "about.me": ["https://about.me/{slug}"],
  "contra.com": ["https://contra.com/{slug}"],
  "gravatar.com": ["https://gravatar.com/{slug}"],
  "goodfirms.co": ["https://www.goodfirms.co/company/{slug}"],
  "selectedfirms.co": ["https://selectedfirms.co/agency/{slug}"],
  "sortlist.com": ["https://www.sortlist.com/agency/{slug}"],
  "topdevelopers.co": ["https://www.topdevelopers.co/profile/{slug}"],
  "trustpilot.com": ["https://www.trustpilot.com/review/{domain}"],
  "business.trustpilot.com": ["https://www.trustpilot.com/review/{domain}"]
};

/** At most this many pages are fetched per check, so discovery stays well inside a job's time slice. */
const MAX_CANDIDATES = 6;

/** Forms of a business name used in profile URLs: "Futuready Media" -> futuready-media, futureadymedia; plus the domain's name. */
export function nameSlugs(businessName: string | null | undefined, websiteDomain: string): string[] {
  const words = (businessName ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const label = websiteDomain.toLowerCase().replace(/^www\./, "").split(".")[0] ?? "";
  return [...new Set([words.join("-"), words.join(""), label].filter((s) => s.length >= 2))];
}

/** The URLs to try for one submission, most likely first. Empty when the destination's profile URLs are unknown. */
export function listingCandidates(o: {
  destinationDomain: string;
  /** The source's `api_config.profile_urls`, if any. */
  configured?: unknown;
  businessName: string | null | undefined;
  websiteDomain: string;
}): string[] {
  const configured = Array.isArray(o.configured) ? o.configured.filter((t): t is string => typeof t === "string" && /^https?:\/\//i.test(t)) : [];
  const templates = configured.length ? configured : (PROFILE_URLS[o.destinationDomain.toLowerCase().replace(/^www\./, "")] ?? []);
  const domain = o.websiteDomain.toLowerCase().replace(/^www\./, "");
  const slugs = nameSlugs(o.businessName, domain);
  const out: string[] = [];
  for (const t of templates) {
    const withDomain = t.replaceAll("{domain}", domain);
    for (const u of withDomain.includes("{slug}") ? slugs.map((s) => withDomain.replaceAll("{slug}", encodeURIComponent(s))) : [withDomain])
      if (!out.includes(u)) out.push(u);
  }
  return out.slice(0, MAX_CANDIDATES);
}
