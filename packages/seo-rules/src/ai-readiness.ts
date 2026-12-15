// AI readiness: can AI assistants and AI search reach, read and quote the site?
// Scored from a finished site-audit crawl (robots.txt, llms.txt, sitemap and the
// crawled pages), so it costs no extra requests. Pure: same input, same output.
import { robotsVerdicts, type LlmsTxtInfo, type PageSeo } from "@sge/crawler";
import { AUDITED_BOTS, type BotPurpose } from "./ai-bots";
import type { AuditPage } from "./audit";

export type ReadinessGroup = "access" | "discovery" | "content";
export type ReadinessStatus = "pass" | "warn" | "fail" | "skip";

export interface ReadinessCheck {
  id: string;
  group: ReadinessGroup;
  label: string;
  weight: number;
  points: number;
  status: ReadinessStatus;
  found: string;
  fix: string;
  why: string;
  /** Up to 5 URLs that show the problem. */
  examples?: string[];
}

export interface BotVerdict {
  id: string;
  name: string;
  company: string;
  purpose: BotPurpose;
  /** null when robots.txt couldn't be judged for the homepage. */
  allowed: boolean | null;
  /** The robots.txt line that decided it. */
  line: string | null;
  /** The robots.txt group that applies: the bot's own, "*", or none. */
  group: string | null;
}

export interface AiReadiness {
  version: 1;
  score: number;
  band: "good" | "needs_work" | "poor";
  checks: ReadinessCheck[];
  bots: BotVerdict[];
  /** Check ids with the most points to gain, most first (up to 3). */
  topFixes: string[];
  /** Set when a blocking problem caps the score, whatever else passes. */
  limit: { score: number; check: string; reason: string } | null;
  homepage: { url: string; words: number | null; ms: number | null; bytes: number | null } | null;
  pagesChecked: number;
}

export interface AiReadinessInput {
  startUrl: string;
  robotsStatus: number | null;
  robotsTxt: string | null;
  /** null on crawls from before llms.txt was checked. */
  llmsTxt: LlmsTxtInfo | null;
  sitemapUrlCount: number;
  pages: AuditPage[];
}

export const READINESS_GROUP_LABEL: Record<ReadinessGroup, string> = { access: "Access", discovery: "Discovery", content: "Content" };
/** The highest score a site with a blocking problem can get (the top of "poor"). */
export const READINESS_CAP = 49;
export const READINESS_THRESHOLDS = { thinWords: 50, homepageWords: 150, fastMs: 1_000, slowMs: 3_000, largeBytes: 1_000_000, descMin: 50, descMax: 170 } as const;

const num = (n: number) => n.toLocaleString("en-IN");
const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
const list = (names: string[]) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

export function bandFor(score: number): AiReadiness["band"] {
  return score >= 80 ? "good" : score >= 50 ? "needs_work" : "poor";
}

export function aiReadiness(input: AiReadinessInput): AiReadiness {
  const start = new URL(input.startUrl);
  const robotsUrl = `${start.origin}/robots.txt`;
  const homeRow = input.pages.find((p) => p.source === "start") ?? input.pages.find((p) => p.url === input.startUrl) ?? null;
  const homeOk = !!homeRow && homeRow.status === "fetched" && homeRow.httpStatus !== null && homeRow.httpStatus < 300 && homeRow.seo !== null;
  const home = homeOk ? (homeRow!.seo as PageSeo) : null;
  const homeUrl = homeRow ? (homeRow.finalUrl ?? homeRow.url) : input.startUrl;

  // Every parsed HTML page, once per landing URL.
  const seen = new Set<string>();
  const htmlPages = input.pages.filter((p) => {
    if (p.status !== "fetched" || p.httpStatus === null || p.httpStatus >= 300 || !p.seo) return false;
    const at = p.finalUrl ?? p.url;
    if (seen.has(at)) return false;
    seen.add(at);
    return true;
  }) as (AuditPage & { seo: PageSeo })[];
  const indexable = htmlPages.filter((p) => !p.seo.noindex);
  const at = (p: AuditPage) => p.finalUrl ?? p.url;

  // ── robots.txt verdicts for the homepage, on the robots.txt's own origin ──
  const status = input.robotsStatus ?? 0;
  const judge = robotsVerdicts(robotsUrl, status, input.robotsTxt ?? "");
  const homePath = `${start.origin}${start.pathname || "/"}${start.search}`;
  const bots: BotVerdict[] = AUDITED_BOTS.map((b) => {
    const v = judge(homePath, b.name);
    return { id: b.id, name: b.name, company: b.company, purpose: b.purpose, allowed: v.allowed, line: v.line, group: v.group };
  });

  const checks: ReadinessCheck[] = [];
  const add = (c: Omit<ReadinessCheck, "points"> & { points?: number }) => {
    const points = c.points ?? (c.status === "pass" ? c.weight : c.status === "warn" ? c.weight / 2 : 0);
    checks.push({ ...c, points: Math.round(points * 10) / 10 });
  };

  // ── Access ───────────────────────────────────────────────────────────────
  add({
    id: "homepage",
    group: "access",
    label: "Homepage loads",
    weight: 15,
    status: homeOk ? "pass" : "fail",
    found: homeOk
      ? `The homepage returned HTTP ${homeRow!.httpStatus}${homeRow!.finalUrl && homeRow!.finalUrl !== homeRow!.url ? ` after redirecting to ${homeRow!.finalUrl}` : ""}.`
      : !homeRow
        ? "The homepage wasn't crawled."
        : homeRow.error
          ? `The homepage couldn't be fetched: ${homeRow.error}`
          : homeRow.httpStatus && homeRow.httpStatus >= 300
            ? `The homepage returned HTTP ${homeRow.httpStatus}.`
            : homeRow.skipReason
              ? `The homepage was skipped: ${homeRow.skipReason}.`
              : "The homepage couldn't be read as a web page.",
    fix: "Make sure the homepage answers with HTTP 200 for bots as well as people. Check firewall, bot-protection and hosting rules.",
    why: "AI crawlers that can't load your homepage can't read or cite anything about you."
  });

  const robotsDown = status === 0 || status >= 500;
  const access = bots.filter((b) => b.purpose !== "training");
  const blocked = access.filter((b) => b.allowed === false);
  const judged = access.filter((b) => b.allowed !== null);
  add({
    id: "ai_bots",
    group: "access",
    label: "AI search and assistant bots allowed",
    weight: 20,
    status: !judged.length ? "skip" : blocked.length === 0 ? "pass" : blocked.length === judged.length ? "fail" : "warn",
    points: judged.length ? (20 * (judged.length - blocked.length)) / judged.length : 0,
    found: !judged.length
      ? "robots.txt couldn't be judged for the homepage."
      : robotsDown
        ? `robots.txt couldn't be read (${status ? `HTTP ${status}` : "no response"}), so careful AI bots stay away from the whole site.`
        : blocked.length === 0
        ? `robots.txt lets all ${judged.length} AI search and assistant bots read the homepage.`
        : `robots.txt blocks ${blocked.length} of ${judged.length}: ${list(blocked.map((b) => b.name))}.`,
    fix: robotsDown
      ? "Make /robots.txt load reliably with HTTP 200, or return 404 if you don't want any rules."
      : blocked.length
      ? `Remove the Disallow rules that match these bots, or add a group such as "User-agent: ${blocked[0]!.name}" with "Allow: /".`
      : "",
    why: "These bots decide whether your pages can appear, and be linked, in ChatGPT, Claude, Perplexity, Google and Bing answers."
  });

  const snippetBlocked = htmlPages.filter((p) => p.seo.nosnippet && at(p) !== at(homeRow ?? p));
  const homeBlocked = home ? home.noindex || !!home.nosnippet : false;
  add({
    id: "snippets",
    group: "access",
    label: "No noindex or nosnippet",
    weight: 12,
    status: !home ? "fail" : homeBlocked ? "fail" : snippetBlocked.length ? "warn" : "pass",
    found: !home
      ? "The homepage couldn't be read, so this couldn't be checked."
      : homeBlocked
        ? `The homepage has ${home.noindex ? "noindex" : "nosnippet"} in its robots meta tag or X-Robots-Tag header.`
        : snippetBlocked.length
          ? `The homepage is fine, but ${plural(snippetBlocked.length, "other page")} ${snippetBlocked.length === 1 ? "has" : "have"} nosnippet or max-snippet:0.`
          : "No crawled page stops search or AI answers from quoting it.",
    fix: "Remove noindex, nosnippet and max-snippet:0 from pages you want AI answers to quote.",
    why: "noindex keeps a page out of search, and nosnippet stops engines quoting it, which AI answers rely on.",
    examples: snippetBlocked.slice(0, 5).map(at)
  });

  const https = homeUrl.startsWith("https:") || start.protocol === "https:";
  add({
    id: "https",
    group: "access",
    label: "HTTPS",
    weight: 5,
    status: https ? "pass" : "fail",
    found: https ? "The site is served over HTTPS." : "The homepage is served over plain HTTP.",
    fix: "Serve the site over HTTPS and redirect HTTP to it.",
    why: "Engines prefer secure pages, and some assistants won't open plain HTTP links."
  });

  const training = bots.filter((b) => b.purpose === "training");
  const trainingBlocked = training.filter((b) => b.allowed === false);
  add({
    id: "training_bots",
    group: "access",
    label: "AI training bots",
    weight: 4,
    status: training.every((b) => b.allowed === null) ? "skip" : trainingBlocked.length ? "warn" : "pass",
    found: robotsDown
      ? "robots.txt couldn't be read, so training bots stay away too."
      : trainingBlocked.length
      ? `robots.txt blocks ${trainingBlocked.length} of ${training.length} training bots: ${list(trainingBlocked.map((b) => b.name))}.`
      : `robots.txt lets all ${training.length} training bots in.`,
    fix: trainingBlocked.length ? "Blocking training is a valid choice. If you'd like future models to know your brand better, allow them." : "",
    why: "Pages used in training shape what assistants know about you without a live search. This doesn't affect AI search results."
  });

  add({
    id: "robots_txt",
    group: "access",
    label: "robots.txt readable",
    weight: 3,
    status: status >= 200 && status < 300 ? "pass" : status >= 400 && status < 500 ? "warn" : "fail",
    found:
      status >= 200 && status < 300
        ? "robots.txt loads."
        : status >= 400 && status < 500
          ? `There is no robots.txt (HTTP ${status}), so every bot may crawl everything.`
          : "robots.txt couldn't be read, so careful bots stay away.",
    fix: "Publish a /robots.txt with your rules for AI bots and a Sitemap: line.",
    why: "robots.txt is where AI bots look first to learn what they may read."
  });

  const ms = homeOk ? homeRow!.durationMs : null;
  add({
    id: "response_time",
    group: "access",
    label: "Response time",
    weight: 3,
    status: ms === null ? "fail" : ms <= READINESS_THRESHOLDS.fastMs ? "pass" : ms <= READINESS_THRESHOLDS.slowMs ? "warn" : "fail",
    found: ms === null ? "No timing: the homepage didn't load." : `The homepage loaded in ${(ms / 1000).toFixed(1)} s.`,
    fix: "Cache the homepage HTML and speed up the server so it answers within a second.",
    why: "Assistants fetching a page for a user give up quickly, and slow sites get crawled less."
  });

  // ── Discovery ────────────────────────────────────────────────────────────
  add({
    id: "sitemap",
    group: "discovery",
    label: "Sitemap",
    weight: 5,
    status: input.sitemapUrlCount > 0 ? "pass" : "fail",
    found: input.sitemapUrlCount > 0 ? `The sitemap lists ${plural(input.sitemapUrlCount, "page")}.` : "No sitemap was found in robots.txt or at /sitemap.xml.",
    fix: "Publish an XML sitemap and add a Sitemap: line to robots.txt.",
    why: "Sitemaps help crawlers find every page, including new ones."
  });

  const llms = input.llmsTxt;
  add({
    id: "llms_txt",
    group: "discovery",
    label: "llms.txt",
    weight: 2,
    status: !llms ? "skip" : llms.found ? (llms.title ? "pass" : "warn") : "fail",
    found: !llms
      ? "This audit ran before llms.txt was checked. Run a new audit."
      : llms.found
        ? `/llms.txt is there${llms.title ? `, titled "${llms.title}"` : ""}, with ${plural(llms.links, "link")}.${llms.note ? ` ${llms.note}` : ""}`
        : `No /llms.txt file.${llms.note ? ` ${llms.note}` : ""}`,
    fix: "Add a /llms.txt file: a # Title line, a one-line summary, then Markdown links to your key pages.",
    why: "llms.txt is a proposed standard that points AI tools to your most useful pages. Few engines use it yet, so it counts for little."
  });

  // ── Content ──────────────────────────────────────────────────────────────
  const noHome = "The homepage couldn't be read, so this couldn't be checked.";
  const thin = indexable.filter((p) => p.seo.wordCount < READINESS_THRESHOLDS.thinWords);
  const homeWords = home?.wordCount ?? null;
  add({
    id: "text_without_js",
    group: "content",
    label: "Text visible without JavaScript",
    weight: 15,
    status:
      homeWords === null
        ? "fail"
        : homeWords < READINESS_THRESHOLDS.thinWords
          ? "fail"
          : homeWords < READINESS_THRESHOLDS.homepageWords || thin.length > indexable.length * 0.2
            ? "warn"
            : "pass",
    found:
      homeWords === null
        ? noHome
        : `The homepage shows ${plural(homeWords, "word")} without JavaScript.${thin.length ? ` ${num(thin.length)} of ${num(indexable.length)} indexable pages show under ${READINESS_THRESHOLDS.thinWords}.` : ""}`,
    fix: "Render the main text on the server (SSR or static HTML) instead of only in the browser.",
    why: "Most AI crawlers don't run JavaScript. Text that only appears after scripts run is invisible to them.",
    examples: thin.slice(0, 5).map(at)
  });

  const withLd = indexable.filter((p) => p.seo.jsonLd.blocks > 0).length;
  add({
    id: "structured_data",
    group: "content",
    label: "Structured data (JSON-LD)",
    weight: 8,
    status: !home ? "fail" : home.jsonLd.blocks === 0 ? "fail" : home.jsonLd.invalid > 0 ? "warn" : "pass",
    found: !home
      ? noHome
      : home.jsonLd.blocks === 0
        ? `The homepage has no JSON-LD.${indexable.length > 1 ? ` ${withLd} of ${indexable.length} indexable pages have some.` : ""}`
        : `The homepage has ${plural(home.jsonLd.blocks, "JSON-LD block")}${home.jsonLd.types.length ? ` (${home.jsonLd.types.slice(0, 5).join(", ")})` : ""}${home.jsonLd.invalid ? `, ${home.jsonLd.invalid} of them invalid` : ""}.${indexable.length > 1 ? ` ${withLd} of ${indexable.length} indexable pages have some.` : ""}`,
    fix: "Add Organization (or LocalBusiness) and WebSite JSON-LD to the homepage, and Article, Product or FAQPage where they fit.",
    why: "Structured data states facts such as your name, logo, address and prices in a form machines read reliably."
  });

  const title = home?.title ?? null;
  add({
    id: "title",
    group: "content",
    label: "Title",
    weight: 5,
    status: !home ? "fail" : title ? "pass" : "fail",
    found: !home ? noHome : title ? `"${title.slice(0, 120)}"` : "The homepage has no <title>.",
    fix: "Give the homepage a clear title naming the brand and what it does.",
    why: "The title is often the label engines show when they cite a page."
  });

  const h1s = home?.h1.length ?? 0;
  add({
    id: "h1",
    group: "content",
    label: "One H1",
    weight: 3,
    status: !home ? "fail" : h1s === 1 ? "pass" : h1s > 1 ? "warn" : "fail",
    found: !home ? noHome : h1s === 1 ? `"${home.h1[0]!.slice(0, 120)}"` : h1s === 0 ? "The homepage has no H1." : `The homepage has ${h1s} H1 headings.`,
    fix: "Use exactly one H1 that says what the page is about.",
    why: "A single main heading tells readers and machines the topic of the page."
  });

  const desc = home?.metaDescription ?? null;
  const dl = desc?.length ?? 0;
  add({
    id: "meta_description",
    group: "content",
    label: "Meta description",
    weight: 3,
    status: !home ? "fail" : !desc ? "fail" : dl >= READINESS_THRESHOLDS.descMin && dl <= READINESS_THRESHOLDS.descMax ? "pass" : "warn",
    found: !home
      ? noHome
      : !desc
        ? "The homepage has no meta description."
        : `${dl} characters${dl < READINESS_THRESHOLDS.descMin ? ", shorter than 50" : dl > READINESS_THRESHOLDS.descMax ? ", longer than 170" : ""}.`,
    fix: "Write a 50–170 character summary of what you offer and who it's for.",
    why: "Engines often reuse the description as the summary next to a citation."
  });

  const canonical = home?.canonical ?? null;
  const canonicalOk = canonical !== null && (canonical === homeUrl || canonical === homeRow?.url);
  add({
    id: "canonical",
    group: "content",
    label: "Canonical link",
    weight: 3,
    status: !home ? "fail" : !canonical ? "fail" : canonicalOk ? "pass" : "warn",
    found: !home ? noHome : !canonical ? "The homepage has no canonical link." : canonicalOk ? "The homepage points to itself." : `The homepage points to ${canonical}.`,
    fix: "Add <link rel=\"canonical\"> with the homepage's own preferred URL.",
    why: "A canonical link tells engines which URL to cite when the same page has several addresses."
  });

  const og = home?.og;
  const ogCount = og ? [og.title, og.description, og.image].filter(Boolean).length : 0;
  add({
    id: "open_graph",
    group: "content",
    label: "Open Graph tags",
    weight: 3,
    status: !home ? "fail" : ogCount === 3 ? "pass" : ogCount > 0 ? "warn" : "fail",
    found: !home
      ? noHome
      : ogCount === 3
        ? "og:title, og:description and og:image are set."
        : `Missing ${list([!og!.title && "og:title", !og!.description && "og:description", !og!.image && "og:image"].filter((x): x is string => !!x))}.`,
    fix: "Add og:title, og:description and og:image to the homepage.",
    why: "Some assistants use Open Graph tags for the title, summary and image of a linked page."
  });

  add({
    id: "lang",
    group: "content",
    label: "Language attribute",
    weight: 2,
    status: !home ? "fail" : home.lang ? "pass" : "fail",
    found: !home ? noHome : home.lang ? `<html lang="${home.lang.slice(0, 20)}">` : "The <html> tag has no lang attribute.",
    fix: "Set <html lang=\"…\"> to the page's language, for example en-IN.",
    why: "The language attribute helps engines answer people in the right language and region."
  });

  const bytes = homeOk ? homeRow!.bytes : null;
  add({
    id: "page_size",
    group: "content",
    label: "Page size",
    weight: 2,
    status: bytes === null ? "fail" : bytes <= READINESS_THRESHOLDS.largeBytes ? "pass" : "warn",
    found: bytes === null ? noHome : `The homepage HTML is ${bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`}.`,
    fix: "Keep the HTML under 1 MB: move inline data, scripts and styles into separate files.",
    why: "Crawlers stop reading very large pages, and may miss text near the end."
  });

  const scored = checks.filter((c) => c.status !== "skip");
  const max = scored.reduce((n, c) => n + c.weight, 0);
  const got = scored.reduce((n, c) => n + c.points, 0);
  // Some problems make everything else moot: AI tools can't use a site they can't fetch, read or quote.
  const failed = (id: string) => checks.find((c) => c.id === id)?.status === "fail";
  const gate = failed("homepage")
    ? { check: "homepage", reason: "the homepage doesn't load" }
    : failed("ai_bots")
      ? { check: "ai_bots", reason: "robots.txt keeps every AI search and assistant bot out" }
      : failed("snippets")
        ? { check: "snippets", reason: "the homepage asks engines not to index or quote it" }
        : failed("text_without_js")
          ? { check: "text_without_js", reason: "AI crawlers see almost no text on the homepage" }
          : null;
  const raw = max ? Math.round((got / max) * 100) : 0;
  const limit = gate && raw > READINESS_CAP ? { score: READINESS_CAP, ...gate } : null;
  const score = limit ? READINESS_CAP : raw;
  const ranked = scored
    .filter((c) => c.status !== "pass" && c.weight - c.points > 0 && c.fix)
    .sort((a, b) => b.weight - b.points - (a.weight - a.points) || b.weight - a.weight)
    .map((c) => c.id);
  // The capping problem comes first: nothing else moves the score until it's fixed.
  const topFixes = (gate ? [gate.check, ...ranked.filter((id) => id !== gate.check)] : ranked).slice(0, 3);

  return {
    version: 1,
    score,
    band: bandFor(score),
    checks,
    bots,
    topFixes,
    limit,
    homepage: homeRow ? { url: homeUrl, words: homeWords, ms: homeOk ? homeRow.durationMs : null, bytes } : null,
    pagesChecked: htmlPages.length
  };
}
