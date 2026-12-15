/**
 * Renders a page in headless Chromium so link verification can see links that the page's scripts add
 * (profiles built by JavaScript from embedded page data). Runs only where Playwright's Chromium is installed:
 * the worker, never a Vercel function.
 *
 * Every connection goes through the egress proxy (the crawler's SSRF policy, DNS pinning). Images, media and
 * fonts are not loaded. The caller has already fetched the page with the crawler, so robots.txt was checked.
 */
import type { Browser } from "playwright";
import { botUserAgent } from "@sge/crawler";
import type { UrlPolicy } from "../net/policy";
import { startEgressProxy } from "./egress-proxy";

export interface RenderedPage {
  status: number;
  url: string;
  html: string;
}

export type PageRenderer = (url: string) => Promise<RenderedPage>;

export async function renderPage(url: string, policy: UrlPolicy, opts: { timeoutMs?: number } = {}): Promise<RenderedPage> {
  policy.assertAllowed(url);
  const { chromium } = await import("playwright");
  const proxy = await startEgressProxy(policy);
  let browser: Browser | null = null;
  try {
    browser = await chromium.launch({
      headless: true,
      proxy: { server: proxy.url, bypass: "<-loopback>" },
      args: ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--no-first-run", "--disable-background-networking"]
    });
    const context = await browser.newContext({ userAgent: botUserAgent(), acceptDownloads: false, serviceWorkers: "block" });
    await context.route("**/*", async (route) => {
      const req = route.request();
      const target = req.url();
      if (target.startsWith("data:") || target.startsWith("blob:")) return route.continue();
      if (["image", "media", "font"].includes(req.resourceType())) return route.abort("blockedbyclient");
      try {
        policy.assertAllowed(target);
        await route.continue();
      } catch {
        await route.abort("blockedbyclient");
      }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(opts.timeoutMs ?? 20_000);
    const nav = await page.goto(url, { waitUntil: "domcontentloaded" });
    // Profiles usually render right after load; don't wait on pages that keep polling.
    await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
    return { status: nav?.status() ?? 0, url: page.url(), html: await page.content() };
  } finally {
    await browser?.close().catch(() => {});
    await proxy.close().catch(() => {});
  }
}
