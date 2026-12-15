import { describe, expect, it } from "vitest";
import { extractPage, looksLikeHtml, normalizeCrawlUrl, parseLlmsTxt, parseRobots, parseSitemap, robotsVerdicts, sameSite } from "../src/crawl-utils";

describe("normalizeCrawlUrl", () => {
  it.each([
    ["https://Example.com:443/a?utm_source=x&b=2&a=1#frag", undefined, "https://example.com/a?a=1&b=2"],
    ["/about", "https://example.com/blog/post", "https://example.com/about"],
    ["../x", "https://example.com/a/b/", "https://example.com/a/x"],
    ["http://example.com:80/", undefined, "http://example.com/"],
    ["?gclid=1", "https://example.com/p", "https://example.com/p"]
  ])("%s (base %s) → %s", (href, base, out) => {
    expect(normalizeCrawlUrl(href, base)).toBe(out);
  });

  it.each(["mailto:a@b.com", "javascript:alert(1)", "tel:+911234", "ftp://example.com/x", "https://u:p@example.com/", "http://[bad"])(
    "rejects %s",
    (href) => expect(normalizeCrawlUrl(href, "https://example.com/")).toBeNull()
  );
});

describe("site scope and file types", () => {
  it("treats www and bare host as the same site, nothing else", () => {
    expect(sameSite("https://www.example.com/x", "example.com")).toBe(true);
    expect(sameSite("https://example.com/x", "www.example.com")).toBe(true);
    expect(sameSite("https://blog.example.com/x", "example.com")).toBe(false);
    expect(sameSite("https://example.com.evil.net/x", "example.com")).toBe(false);
  });
  it("skips non-HTML resources", () => {
    expect(looksLikeHtml("https://example.com/report.PDF")).toBe(false);
    expect(looksLikeHtml("https://example.com/img/logo.png?v=2")).toBe(false);
    expect(looksLikeHtml("https://example.com/about")).toBe(true);
    expect(looksLikeHtml("https://example.com/page.html")).toBe(true);
  });
});

describe("extractPage", () => {
  it("collects followable links, title, base href and robots meta", () => {
    const html = `<html><head><title>  Hello
      World </title><base href="https://example.com/sub/"><meta name="ROBOTS" content="noindex, follow"></head>
      <body><a href="a">A</a><a href="/b#x">B</a><a href="https://other.net/">O</a>
      <a href="/c" rel="nofollow ugc">C</a><a href="mailto:x@y.z">M</a><a href="a">dup</a></body></html>`;
    const p = extractPage(html, "https://example.com/page");
    expect(p.title).toBe("Hello World");
    expect(p.links.sort()).toEqual(["https://example.com/b", "https://example.com/sub/a", "https://other.net/"]);
    expect(p).toMatchObject({ noindex: true, nofollow: false });
  });
});

describe("parseRobots (RFC 9309)", () => {
  const txt = `User-agent: *\nDisallow: /private\nCrawl-delay: 2\nSitemap: https://example.com/sitemap.xml\n\nUser-agent: SEOGrowthEngineBot\nDisallow: /no-bots\n`;
  it("applies the group for our token", () => {
    const r = parseRobots("https://example.com/robots.txt", 200, txt);
    expect(r.isAllowed("https://example.com/no-bots/x")).toBe(false);
    expect(r.isAllowed("https://example.com/private")).toBe(true); // our specific group overrides *
    expect(r.sitemaps).toEqual(["https://example.com/sitemap.xml"]);
  });
  it("uses * rules and crawl-delay when no specific group exists", () => {
    const r = parseRobots("https://example.com/robots.txt", 200, `User-agent: *\nDisallow: /private\nCrawl-delay: 2\n`);
    expect(r.isAllowed("https://example.com/private/a")).toBe(false);
    expect(r.isAllowed("https://example.com/public")).toBe(true);
    expect(r.crawlDelayMs).toBe(2000);
  });
  it("404 allows everything; 5xx or unreachable allows nothing", () => {
    expect(parseRobots("https://e.com/robots.txt", 404, "").isAllowed("https://e.com/x")).toBe(true);
    expect(parseRobots("https://e.com/robots.txt", 503, "").isAllowed("https://e.com/x")).toBe(false);
    expect(parseRobots("https://e.com/robots.txt", 0, "").isAllowed("https://e.com/x")).toBe(false);
  });
});

describe("parseSitemap", () => {
  it("reads urlsets and sitemap indexes", () => {
    const urlset = `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc> https://example.com/a </loc></url><url><loc>https://example.com/b?utm_medium=x</loc></url></urlset>`;
    expect(parseSitemap(urlset, "https://example.com/sitemap.xml")).toEqual({
      pages: ["https://example.com/a", "https://example.com/b"],
      sitemaps: []
    });
    const index = `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>https://example.com/s1.xml</loc></sitemap></sitemapindex>`;
    expect(parseSitemap(index, "https://example.com/sitemap.xml")).toEqual({ pages: [], sitemaps: ["https://example.com/s1.xml"] });
  });
});

describe("robotsVerdicts", () => {
  const ROBOTS = [
    "User-agent: GPTBot",
    "Disallow: /",
    "",
    "User-agent: ClaudeBot",
    "User-agent: Claude-SearchBot",
    "Disallow: /private",
    "Allow: /",
    "",
    "User-agent: *",
    "Disallow: /admin",
    "Allow: /admin/public"
  ].join("\n");
  const judge = robotsVerdicts("https://site.test/robots.txt", 200, ROBOTS);

  it("uses the bot's own group, else *, and names the deciding line", () => {
    expect(judge("https://site.test/", "GPTBot")).toEqual({ allowed: false, line: "Disallow: /", group: "GPTBot" });
    expect(judge("https://site.test/", "ClaudeBot")).toEqual({ allowed: true, line: "Allow: /", group: "ClaudeBot" });
    expect(judge("https://site.test/private/x", "Claude-SearchBot")).toMatchObject({ allowed: false, line: "Disallow: /private" });
    expect(judge("https://site.test/", "PerplexityBot")).toEqual({ allowed: true, line: null, group: "*" });
    expect(judge("https://site.test/admin/x", "PerplexityBot")).toMatchObject({ allowed: false, line: "Disallow: /admin", group: "*" });
    // Longest match wins.
    expect(judge("https://site.test/admin/public/a", "OAI-SearchBot")).toMatchObject({ allowed: true, line: "Allow: /admin/public" });
  });

  it("matches tokens case-insensitively and ignores versions in user-agent lines", () => {
    const j = robotsVerdicts("https://site.test/robots.txt", 200, "user-agent: gptbot/1.1\ndisallow: /\n");
    expect(j("https://site.test/", "GPTBot")).toEqual({ allowed: false, line: "disallow: /", group: "GPTBot" });
    expect(j("https://site.test/", "ClaudeBot")).toEqual({ allowed: true, line: null, group: null });
  });

  it("follows RFC 9309 for missing and unreachable files, and won't judge other hosts", () => {
    expect(robotsVerdicts("https://site.test/robots.txt", 404, "")("https://site.test/", "GPTBot")).toEqual({ allowed: true, line: null, group: null });
    expect(robotsVerdicts("https://site.test/robots.txt", 503, "")("https://site.test/", "GPTBot")).toMatchObject({ allowed: false });
    expect(robotsVerdicts("https://site.test/robots.txt", 0, "")("https://site.test/", "GPTBot")).toMatchObject({ allowed: false });
    expect(judge("https://other.test/", "GPTBot").allowed).toBeNull();
  });
});

describe("parseLlmsTxt", () => {
  it("reads the title and counts Markdown links", () => {
    const body = "# Futuready Media\n\n> Digital marketing agency.\n\n## Services\n- [SEO](https://x.test/seo): search\n- [Ads](/ads)\n[broken](\n";
    expect(parseLlmsTxt(200, body)).toEqual({ status: 200, found: true, bytes: Buffer.byteLength(body), title: "Futuready Media", links: 2, note: null });
  });

  it("explains files that don't count", () => {
    expect(parseLlmsTxt(404, "")).toMatchObject({ found: false, note: null });
    expect(parseLlmsTxt(500, "")).toMatchObject({ found: false, note: "Returned HTTP 500." });
    expect(parseLlmsTxt(0, "")).toMatchObject({ found: false, note: "Couldn't be fetched." });
    expect(parseLlmsTxt(200, "<!doctype html><html>", "text/plain")).toMatchObject({ found: false, note: "The address returns a web page, not a text file." });
    expect(parseLlmsTxt(200, "hello", "text/html; charset=utf-8")).toMatchObject({ found: false });
    expect(parseLlmsTxt(200, "  \n")).toMatchObject({ found: false, note: "The file is empty." });
    expect(parseLlmsTxt(200, "Just text\n- [a](/a)")).toMatchObject({ found: true, title: null, links: 1, note: 'It doesn\'t start with a "# Title" line.' });
  });

  it("stays fast on hostile input", () => {
    const evil = "[".repeat(100_000) + "](" + "(".repeat(100_000);
    const t = performance.now();
    parseLlmsTxt(200, `# T\n${evil}`);
    expect(performance.now() - t).toBeLessThan(500);
  });
});
