import { describe, expect, it } from "vitest";
import { botInfoUrl, botUserAgent, ROBOTS_TOKEN } from "../src/identity";

describe("the crawler's name", () => {
  it("points at the info page of the app's own address", () => {
    expect(botInfoUrl("https://app.example.com")).toBe("https://app.example.com/bot");
    expect(botUserAgent("https://app.example.com")).toBe("Mozilla/5.0 (compatible; SEOGrowthEngineBot/1.0; +https://app.example.com/bot)");
  });

  it("tolerates a trailing slash, spaces and a path prefix, and drops everything else", () => {
    expect(botInfoUrl(" https://app.example.com/ ")).toBe("https://app.example.com/bot");
    expect(botInfoUrl("https://example.com/seo/")).toBe("https://example.com/seo/bot");
    expect(botInfoUrl("https://user:secret@app.example.com:8443/?x=1#y")).toBe("https://app.example.com:8443/bot");
  });

  it("names no address a stranger could not open", () => {
    for (const url of [undefined, "", "not a url", "http://app.example.com", "http://localhost:3000", "https://localhost:3000", "https://dev.localhost", "https://127.0.0.1", "https://[::1]:3000"]) {
      expect(botInfoUrl(url), String(url)).toBeNull();
      expect(botUserAgent(url), String(url)).toBe("Mozilla/5.0 (compatible; SEOGrowthEngineBot/1.0)");
    }
  });

  it("always carries the token robots.txt rules are matched against", () => {
    expect(botUserAgent(undefined)).toContain(`${ROBOTS_TOKEN}/`);
    expect(botUserAgent("https://app.example.com")).toContain(`${ROBOTS_TOKEN}/`);
  });
});
