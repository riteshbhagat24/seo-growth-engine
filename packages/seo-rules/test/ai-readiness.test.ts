import { describe, expect, it } from "vitest";
import { AI_BOTS, AUDITED_BOTS } from "../src/ai-bots";
import { aiReadiness, bandFor, type AiReadinessInput } from "../src/ai-readiness";
import { doc, site, U } from "./fixture-site";

const LLMS = { status: 200, found: true, bytes: 120, title: "Fixture", links: 4, note: null };

/** A site that passes every check, with overrides. */
function input(over: Partial<AiReadinessInput> = {}, pages?: Parameters<typeof site>[0]): AiReadinessInput {
  const home = doc({ path: "/", head: '<meta property="og:description" content="d">' });
  return {
    startUrl: U("/"),
    robotsStatus: 200,
    robotsTxt: "User-agent: *\nDisallow: /admin\n",
    llmsTxt: LLMS,
    sitemapUrlCount: 12,
    pages: site(pages ?? { "/": { html: home }, "/about": { html: doc({ path: "/about" }) } }).pages,
    ...over
  };
}
const check = (r: ReturnType<typeof aiReadiness>, id: string) => r.checks.find((c) => c.id === id)!;

describe("bot catalogue", () => {
  it("has unique ids and names, and audits the bots that obey robots.txt", () => {
    expect(new Set(AI_BOTS.map((b) => b.id)).size).toBe(AI_BOTS.length);
    expect(new Set(AI_BOTS.map((b) => b.name.toLowerCase())).size).toBe(AI_BOTS.length);
    expect(AUDITED_BOTS.map((b) => b.name)).toEqual(expect.arrayContaining(["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-SearchBot", "PerplexityBot", "Google-Extended"]));
  });
});

describe("aiReadiness", () => {
  it("scores a well-prepared site 100 and lists every audited bot as allowed", () => {
    const r = aiReadiness(input());
    expect(r.score).toBe(100);
    expect(r.band).toBe("good");
    expect(r.topFixes).toEqual([]);
    expect(r.limit).toBeNull();
    expect(r.checks.every((c) => c.status === "pass")).toBe(true);
    expect(r.bots).toHaveLength(AUDITED_BOTS.length);
    expect(r.bots.every((b) => b.allowed === true && b.group === "*")).toBe(true);
    expect(r.homepage).toMatchObject({ url: U("/"), ms: 120 });
    expect(r.pagesChecked).toBe(2);
  });

  it("weights blocked AI search bots heavily and training bots lightly", () => {
    const search = aiReadiness(input({ robotsTxt: "User-agent: OAI-SearchBot\nDisallow: /\n\nUser-agent: PerplexityBot\nDisallow: /\n" }));
    const ai = check(search, "ai_bots");
    expect(ai.status).toBe("warn");
    expect(ai.found).toContain("blocks 2 of");
    expect(ai.found).toContain("OAI-SearchBot and PerplexityBot");
    expect(ai.points).toBeLessThan(ai.weight);
    expect(search.bots.find((b) => b.id === "oai-searchbot")).toMatchObject({ allowed: false, line: "Disallow: /", group: "OAI-SearchBot" });
    expect(search.topFixes[0]).toBe("ai_bots");

    const training = aiReadiness(input({ robotsTxt: "User-agent: GPTBot\nUser-agent: CCBot\nDisallow: /\n" }));
    expect(check(training, "training_bots")).toMatchObject({ status: "warn", points: 2 });
    expect(check(training, "ai_bots").status).toBe("pass");
    expect(training.score).toBe(98);

    const all = aiReadiness(input({ robotsTxt: "User-agent: *\nDisallow: /\n" }));
    expect(check(all, "ai_bots")).toMatchObject({ status: "fail", points: 0 });
    // Everything else passes, but no AI bot can get in: capped.
    expect(all).toMatchObject({ score: 49, band: "poor", limit: { score: 49, check: "ai_bots" } });
    expect(all.topFixes[0]).toBe("ai_bots");
    expect(search.limit).toBeNull();
  });

  it("explains an unreadable robots.txt, and treats a missing one as allow-all", () => {
    const down = aiReadiness(input({ robotsStatus: 503, robotsTxt: "" }));
    expect(check(down, "ai_bots").found).toContain("couldn't be read (HTTP 503)");
    expect(check(down, "robots_txt").status).toBe("fail");
    const missing = aiReadiness(input({ robotsStatus: 404, robotsTxt: "" }));
    expect(check(missing, "ai_bots").status).toBe("pass");
    expect(check(missing, "robots_txt").status).toBe("warn");
  });

  it("fails pages that hide from AI answers", () => {
    const noindex = aiReadiness(input({}, { "/": { html: doc({ path: "/", head: '<meta name="robots" content="noindex">' }) } }));
    expect(check(noindex, "snippets")).toMatchObject({ status: "fail" });
    expect(check(noindex, "snippets").found).toContain("noindex");
    expect(noindex.limit).toMatchObject({ score: 49, check: "snippets" });
    const other = aiReadiness(
      input({}, { "/": { html: doc({ path: "/" }) }, "/quote-me-not": { html: doc({ path: "/quote-me-not", head: '<meta name="robots" content="max-snippet:0">' }) } })
    );
    expect(check(other, "snippets")).toMatchObject({ status: "warn", examples: [U("/quote-me-not")] });
  });

  it("flags JavaScript-only pages, missing metadata and slow, heavy homepages", () => {
    const r = aiReadiness(
      input({}, {
        "/": {
          html: doc({ path: "/", body: "Loading…", title: null, description: null, canonical: null, og: false, schema: false, lang: null, h1: [] }),
          durationMs: 4200,
          bytes: 2_500_000
        }
      })
    );
    for (const id of ["text_without_js", "structured_data", "title", "h1", "meta_description", "canonical", "open_graph", "lang", "response_time"])
      expect(check(r, id).status, id).toBe("fail");
    expect(check(r, "page_size").status).toBe("warn");
    expect(check(r, "text_without_js").found).toMatch(/shows \d+ words? without JavaScript/);
    expect(r).toMatchObject({ band: "poor", limit: { check: "text_without_js" } });
    expect(r.topFixes[0]).toBe("text_without_js");
  });

  it("warns on a short homepage or many thin pages", () => {
    const short = aiReadiness(input({}, { "/": { html: doc({ path: "/", body: Array.from({ length: 80 }, (_, i) => `w${i}`).join(" ") }) } }));
    expect(check(short, "text_without_js").status).toBe("warn");
    const thin: Parameters<typeof site>[0] = { "/": { html: doc({ path: "/" }) } };
    for (const p of ["/a", "/b"]) thin[p] = { html: doc({ path: p, body: "Tiny." }) };
    const r = aiReadiness(input({}, thin));
    expect(check(r, "text_without_js")).toMatchObject({ status: "warn", examples: [U("/a"), U("/b")] });
  });

  it("fails everything that needs the homepage when it doesn't load", () => {
    const r = aiReadiness(input({}, { "/": { httpStatus: 500 }, "/about": { html: doc({ path: "/about" }) } }));
    expect(check(r, "homepage")).toMatchObject({ status: "fail", found: "The homepage returned HTTP 500." });
    expect(check(r, "title").found).toContain("couldn't be read");
    expect(r.homepage).toMatchObject({ words: null, ms: null });
    expect(r.score).toBeLessThan(50);
    expect(r.limit?.check ?? "homepage").toBe("homepage");
    expect(r.topFixes[0]).toBe("homepage");
  });

  it("skips llms.txt on old crawls and scores it lightly otherwise", () => {
    const old = aiReadiness(input({ llmsTxt: null }));
    expect(check(old, "llms_txt").status).toBe("skip");
    expect(old.score).toBe(100);
    const none = aiReadiness(input({ llmsTxt: { status: 404, found: false, bytes: 0, title: null, links: 0, note: null } }));
    expect(check(none, "llms_txt")).toMatchObject({ status: "fail", found: "No /llms.txt file." });
    expect(none.score).toBe(98);
    const html = aiReadiness(input({ llmsTxt: { status: 200, found: false, bytes: 10, title: null, links: 0, note: "The address returns a web page, not a text file." } }));
    expect(check(html, "llms_txt").found).toContain("web page");
  });

  it("follows a redirected homepage and judges robots.txt on the start URL's own path", () => {
    const r = aiReadiness(
      input({ startUrl: U("/en/"), robotsTxt: "User-agent: GPTBot\nDisallow: /en/\n" }, { "/en/": { html: doc({ path: "/en/", canonical: U("/en/") }), source: "start" } })
    );
    expect(r.bots.find((b) => b.id === "gptbot")).toMatchObject({ allowed: false, line: "Disallow: /en/" });
    expect(check(r, "canonical").status).toBe("pass");
  });

  it("bands scores", () => {
    expect([bandFor(80), bandFor(79), bandFor(50), bandFor(49)]).toEqual(["good", "needs_work", "needs_work", "poor"]);
  });
});
