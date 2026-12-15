/** AI crawler log reading and AI traffic source matching: pure functions, no database. */
import { describe, expect, it } from "vitest";
import {
  anyDay,
  botForUserAgent,
  cleanPath,
  createLogReader,
  LOG_LIMITS,
  parseClfLine,
  parseJsonLine,
  sampleLog,
  summarizeLog,
  validDay
} from "../src/logs";
import { aiAssistantFor } from "../src/traffic";

const GPT = "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot";
const CLAUDE = "Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)";
const GOOGLE = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
const HUMAN = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 Safari/605.1.15";
const clf = (ua: string, path = "/", status = 200, day = "10/Dec/2026") => `203.0.113.9 - - [${day}:13:55:36 +0530] "GET ${path} HTTP/1.1" ${status} 5120 "-" "${ua}"`;

describe("user agents", () => {
  it("matches AI and search bots by token, case-insensitively, and nothing else", () => {
    expect(botForUserAgent(GPT)?.id).toBe("gptbot");
    expect(botForUserAgent("mozilla/5.0 (compatible; chatgpt-user/1.0)")?.id).toBe("chatgpt-user");
    expect(botForUserAgent("Mozilla/5.0 (compatible; OAI-SearchBot/1.0)")?.id).toBe("oai-searchbot");
    expect(botForUserAgent(CLAUDE)?.id).toBe("claudebot");
    expect(botForUserAgent("Claude-User/1.0")?.id).toBe("claude-user");
    expect(botForUserAgent("Perplexity-User/1.0")?.id).toBe("perplexity-user");
    expect(botForUserAgent("PerplexityBot/1.0")?.id).toBe("perplexitybot");
    expect(botForUserAgent(GOOGLE)).toMatchObject({ id: "googlebot", logs: "search" });
    expect(botForUserAgent(HUMAN)).toBeNull();
    expect(botForUserAgent("")).toBeNull();
    // Google-Extended is a robots.txt token only: it never appears in logs.
    expect(botForUserAgent("Google-Extended")).toBeNull();
  });
});

describe("log lines", () => {
  it("reads combined, common and vhost-prefixed lines", () => {
    expect(parseClfLine(clf(GPT, "/pricing?utm_source=x#top", 301))).toEqual({ format: "combined", day: "2026-12-10", path: "/pricing", status: 301, ua: GPT });
    expect(parseClfLine(`example.com:443 ${clf(CLAUDE)}`)).toMatchObject({ format: "combined", ua: CLAUDE });
    expect(parseClfLine(`10.0.0.1 - frank [10/Oct/2026:13:55:36 -0700] "GET /a.gif HTTP/1.0" 200 2326`)).toMatchObject({ format: "common", path: "/a.gif", ua: "" });
    expect(parseClfLine(`1.2.3.4 - - [10/Oct/2026:13:55:36 +0000] "GET /q\\"x HTTP/1.1" 404 0 "-" "a \\"quoted\\" UA"`)).toMatchObject({ path: '/q"x', ua: 'a "quoted" UA' });
    expect(parseClfLine(`1.2.3.4 - - [31/Feb/2026:00:00:00 +0000] "GET / HTTP/1.1" 200 1 "-" "x"`)).toMatchObject({ day: null });
    expect(parseClfLine("not a log line")).toBeNull();
    expect(parseClfLine(`1.2.3.4 - - [10/Oct/2026:13:55:36 +0000] "GET / HTTP/1.1" 999 1 "-" "x"`)).toBeNull();
  });

  it("reads nginx, Cloudflare and Google Cloud JSON", () => {
    expect(parseJsonLine(JSON.stringify({ time_iso8601: "2026-12-09T10:00:00+05:30", request_uri: "/a?b=1", status: "200", http_user_agent: GPT }))).toEqual({
      format: "json",
      day: "2026-12-09",
      path: "/a",
      status: 200,
      ua: GPT
    });
    expect(parseJsonLine(JSON.stringify({ EdgeStartTimestamp: 1_797_000_000_000_000_000, ClientRequestURI: "/cf", EdgeResponseStatus: 404, ClientRequestUserAgent: CLAUDE })))
      .toMatchObject({ path: "/cf", status: 404, ua: CLAUDE, day: expect.stringMatching(/^2026-/) });
    expect(
      parseJsonLine(JSON.stringify({ timestamp: "2026-12-08T23:59:59Z", httpRequest: { requestUrl: "https://site.test/gcp?x=1", status: 503, userAgent: GOOGLE } }))
    ).toEqual({ format: "json", day: "2026-12-08", path: "/gcp", status: 503, ua: GOOGLE });
    expect(parseJsonLine(JSON.stringify({ request: "GET /old HTTP/1.1", status: 301, user_agent: "x" }))).toMatchObject({ path: "/old", status: 301 });
    expect(parseJsonLine("{bad json")).toBeNull();
    expect(parseJsonLine("[1,2]")).toBeNull();
    expect(parseJsonLine(JSON.stringify({ status: { nested: 1 }, uri: "/" }))).toBeNull();
  });

  it("cleans paths and days", () => {
    expect(cleanPath("https://site.test/a/b?x#y")).toBe("/a/b");
    expect(cleanPath("-")).toBe("(none)");
    expect(cleanPath("javascript:alert(1)")).toBe("(invalid)");
    expect(cleanPath(`/${"a".repeat(400)}`)).toHaveLength(300);
    expect(validDay(2026, 2, 29)).toBeNull();
    expect(validDay(2028, 2, 29)).toBe("2028-02-29");
    expect(anyDay("2026-13-01T00:00:00Z")).toBeNull();
    expect(anyDay(1_797_000_000)).toMatch(/^2026-/);
    expect(anyDay("[10/Dec/2026:13:55:36 +0530]")).toBe("2026-12-10");
  });
});

describe("log summary", () => {
  it("counts AI bots, search bots and people separately", () => {
    const s = summarizeLog(
      [
        "# a comment",
        clf(GPT, "/a"),
        clf(GPT, "/a", 200, "11/Dec/2026"),
        clf(GPT, "/gone", 404, "11/Dec/2026"),
        clf(CLAUDE, "/b", 503),
        clf(GOOGLE, "/a"),
        clf(HUMAN, "/a"),
        "",
        "garbage line"
      ].join("\r\n")
    );
    expect(s).toMatchObject({ format: "combined", lines: 7, skipped: 1, requests: 6, aiRequests: 4, searchRequests: 1, firstDay: "2026-12-10", lastDay: "2026-12-11" });
    expect(s.status).toEqual({ "2xx": 2, "3xx": 0, "4xx": 1, "5xx": 1 });
    expect(s.bots.map((b) => [b.id, b.requests])).toEqual([["gptbot", 3], ["claudebot", 1], ["googlebot", 1]]);
    expect(s.bots[0]).toMatchObject({ firstDay: "2026-12-10", lastDay: "2026-12-11", topPaths: [{ path: "/a", n: 2 }, { path: "/gone", n: 1 }] });
    expect(s.bots[0]!.errorPaths).toEqual([{ path: "/gone", status: 404, n: 1 }]);
    expect(s.daily).toEqual([
      { date: "2026-12-10", counts: { OpenAI: 1, Anthropic: 1 } },
      { date: "2026-12-11", counts: { OpenAI: 2 } }
    ]);
    expect(s.errorPages).toEqual([
      { path: "/b", status: 503, n: 1, bots: ["ClaudeBot"] },
      { path: "/gone", status: 404, n: 1, bots: ["GPTBot"] }
    ]);
    // Only totals: no IPs or user agents anywhere in what's uploaded.
    const json = JSON.stringify(s);
    expect(json).not.toContain("203.0.113");
    expect(json).not.toContain("Mozilla");
  });

  it("gives the same totals however the text is split into chunks", () => {
    const text = sampleLog("2026-12-14", 5, 80);
    const whole = summarizeLog(text);
    for (const size of [1, 7, 333, 4096]) {
      const r = createLogReader();
      for (let i = 0; i < text.length; i += size) r.push(text.slice(i, i + size));
      expect(r.end()).toEqual(whole);
    }
    expect(whole.lines).toBe(400);
    expect(whole.aiRequests).toBeGreaterThan(50);
    expect(whole.errorPages.some((e) => e.path === "/old-offer" && e.status === 404)).toBe(true);
  });

  it("reads IIS W3C logs from their #Fields line", () => {
    const s = summarizeLog(
      [
        "#Software: Microsoft Internet Information Services 10.0",
        "#Fields: date time s-ip cs-method cs-uri-stem cs-uri-query s-port c-ip cs(User-Agent) sc-status",
        "2026-12-10 10:00:00 10.0.0.1 GET /iis - 443 1.2.3.4 Mozilla/5.0+(compatible;+GPTBot/1.2) 200",
        "2026-12-10 10:00:01 10.0.0.1 GET /iis2 - 443 1.2.3.4 - 404"
      ].join("\n")
    );
    expect(s).toMatchObject({ format: "w3c", requests: 2, aiRequests: 1, firstDay: "2026-12-10" });
    expect(s.bots[0]!.topPaths).toEqual([{ path: "/iis", n: 1 }]);
  });

  it("caps memory and skips over-long lines, even across chunks", () => {
    const r = createLogReader();
    r.push(clf(GPT) + "\n" + "x".repeat(LOG_LIMITS.lineChars + 10));
    r.push("y".repeat(1000));
    r.push("\n" + clf(CLAUDE) + "\n");
    const s = r.end();
    expect(s).toMatchObject({ lines: 3, skipped: 1, requests: 2, aiRequests: 2 });

    const many = createLogReader();
    for (let i = 0; i < LOG_LIMITS.pathsPerBot + 50; i++) many.push(clf(GPT, `/p${i}`) + "\n");
    const m = many.end();
    expect(m.truncated).toBe(true);
    expect(m.bots[0]).toMatchObject({ requests: LOG_LIMITS.pathsPerBot + 50 });
    expect(m.bots[0]!.topPaths).toHaveLength(LOG_LIMITS.topPaths);
  });

  it("stays fast on hostile input", () => {
    const evil = [
      `"${"\\".repeat(30_000)}`,
      `[${"[".repeat(30_000)}`,
      `1.2.3.4 - - [10/Oct/2026:13:55:36 +0000] "${"\\\"".repeat(15_000)}`,
      `{${'"a":'.repeat(10_000)}`,
      `1.2.3.4 - - [10/Oct/2026:13:55:36 +0000] "GET / HTTP/1.1" 200 1 "-" "${"GPTBot ".repeat(8_000)}"`
    ].join("\n");
    const t = performance.now();
    summarizeLog(evil.repeat(5));
    expect(performance.now() - t).toBeLessThan(1_000);
  });
});

describe("AI traffic sources", () => {
  it.each([
    ["chatgpt.com", "ChatGPT"],
    ["chat.openai.com", "ChatGPT"],
    ["www.perplexity.ai", "Perplexity"],
    ["perplexity", "Perplexity"],
    ["claude.ai", "Claude"],
    ["https://claude.ai/chat/abc", "Claude"],
    ["gemini.google.com", "Gemini"],
    ["copilot.microsoft.com", "Copilot"],
    ["chat.deepseek.com", "DeepSeek"],
    ["CHATGPT", "ChatGPT"],
    ["Perplexity.AI.", "Perplexity"]
  ])("%s → %s", (source, name) => expect(aiAssistantFor(source)).toBe(name));

  it.each(["google", "google.com", "(direct)", "(not set)", "notchatgpt.com", "chatgpt.com.evil.test", "claude.ai.example.com", "openai.com", "bing.com", ""])(
    "%s is not AI",
    (source) => expect(aiAssistantFor(source)).toBeNull()
  );
});
