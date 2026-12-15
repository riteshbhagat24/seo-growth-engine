import { expect, test, type Page } from "@playwright/test";
import { setWorkspacePlan } from "./db";
import { linkFromEmail, strongPassword, uniqueEmail } from "./mail";

/**
 * M4 end-to-end: the first website is audited as soon as it is added, a real
 * audit of example.com (crawl → link checks → rules → score, processed in the
 * background). A free plan shows the basic audit and points to sales for the
 * rest. On a paid plan: issue drill-down, CSV export, audit schedule, on-page
 * analysis and the integrations page.
 * Needs internet access; set E2E_SKIP_NETWORK=1 to skip the network parts.
 */
test.describe.configure({ mode: "serial" });

/** The built-in sales address (SALES_EMAIL is not set for the test server). */
const SALES = "hello@futureadymedia.com";

let page: Page;
let websiteUrl = "";
let auditUrl = "";
let workspaceBase = "";

test("sign up and add the first website: its audit starts by itself", async ({ browser }) => {
  const who = { name: "Audrey Auditor", email: uniqueEmail("audit"), password: strongPassword() };
  const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": `198.18.10.${Math.floor(Math.random() * 200) + 1}` } });
  page = await ctx.newPage();
  await page.goto("/sign-up");
  await page.getByLabel("Your name").fill(who.name);
  await page.getByLabel("Work email").fill(who.email);
  await page.getByLabel("Password", { exact: true }).fill(who.password);
  await page.getByLabel("Confirm password").fill(who.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.goto(await linkFromEmail(who.email, /Verify your email/));
  workspaceBase = new URL(page.url()).pathname;

  // A new workspace opens by asking for its first website.
  await expect(page.getByRole("heading", { name: "Add your first website" })).toBeVisible();
  await page.getByLabel("Website address").fill("example.com");
  await page.getByRole("button", { name: "Add website and run audit" }).click();
  await expect(page).toHaveURL(/\/websites\/[0-9a-f-]{36}\/audits\/[0-9a-f-]{36}$/);
  auditUrl = page.url();
  websiteUrl = auditUrl.split("/audits/")[0]!;
  await expect(page.getByRole("heading", { name: "example.com", exact: true })).toBeVisible();
  await expect(page.getByText("audits cover up to 25 pages")).toBeVisible(); // unverified
});

test("the audit completes in the background, and a free plan shows the basic audit", async () => {
  test.skip(!!process.env.E2E_SKIP_NETWORK, "network-dependent");
  test.setTimeout(180_000);
  await page.goto(auditUrl);
  // No manual reload: the page polls and refreshes itself.
  await expect(page.getByText("Completed", { exact: true })).toBeVisible({ timeout: 150_000 });
  await expect(page.getByRole("img", { name: /Health score: \d+ out of 100/ })).toBeVisible();
  await expect(page.getByText("Pages analysed")).toBeVisible();

  // Issues are listed by name. The pages behind them, the export and the crawl are for paid plans.
  await expect(page.locator("table tbody tr").first()).toBeVisible();
  await expect(page.locator("table a")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Download issues (CSV)" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "View crawled pages" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "See the pages behind each issue" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "Contact sales" })).toHaveAttribute("href", new RegExp(`^mailto:${SALES}\\?subject=`));

  // Asking for them directly is refused too.
  await page.goto(`${auditUrl}/issues/missing_h1`);
  await expect(page.getByRole("heading", { name: "The full audit is part of a paid plan" })).toBeVisible();
  const csv = await page.request.get(`/api${workspaceBase}/audits/${auditUrl.split("/").pop()}/csv`);
  expect(csv.status()).toBe(402);
  expect(await csv.text()).toContain(`Contact sales at ${SALES}`);

  // The website page shows the score and the top issues, and how to get more.
  await page.goto(websiteUrl);
  await expect(page.getByRole("heading", { name: "Top issues" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "See more with a paid plan" })).toBeVisible();
});

test("the other sections are locked on a free plan and point to sales", async () => {
  const sections = [
    ["onpage", "On-page analysis"],
    ["keywords", "Keyword tracking"],
    ["search", "Search performance"],
    ["traffic", "Traffic"],
    ["backlinks", "Backlinks"],
    ["ai", "AI visibility"]
  ] as const;
  for (const [path, title] of sections) {
    await page.goto(`${websiteUrl}/${path}`);
    await expect(page.getByRole("heading", { name: `${title} is part of a paid plan` })).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: SALES })).toHaveAttribute("href", /^mailto:/);
  }
  await page.goto(`${websiteUrl}/audits`);
  await expect(page.getByRole("heading", { name: "Automatic audits and Core Web Vitals" })).toBeVisible();
  await expect(page.getByLabel("Automatic audits")).toHaveCount(0);

  await page.goto(`${workspaceBase}/settings/integrations`);
  await expect(page.getByRole("heading", { name: "Integrations is part of a paid plan" })).toBeVisible();
  await page.goto(`${workspaceBase}/settings/usage`);
  await expect(page.getByText("Free", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Subscribe to see more" })).toBeVisible();
});

test("once sales moves the workspace to a paid plan, the sections open", async () => {
  await setWorkspacePlan(workspaceBase.split("/")[2]!, "pro");
  await page.goto(`${websiteUrl}/keywords`);
  await expect(page.getByText("Track the keywords that matter")).toBeVisible();
  await expect(page.getByRole("heading", { name: /is part of a paid plan/ })).toHaveCount(0);
  await page.goto(`${workspaceBase}/settings/usage`);
  await expect(page.getByText("Pro", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Change your plan" })).toBeVisible();
});

test("a paid plan opens the issue details, the export and the crawled pages", async () => {
  test.skip(!!process.env.E2E_SKIP_NETWORK, "network-dependent");
  await page.goto(auditUrl);

  // Issues table → drill-down with explanation and fix.
  const firstIssue = page.locator("table a").first();
  await expect(firstIssue).toBeVisible();
  await firstIssue.click();
  await expect(page.getByRole("heading", { name: "Why it matters" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "How to fix it" })).toBeVisible();
  await page.getByRole("link", { name: "← Audit" }).click();

  // CSV export (same session cookie).
  const csvHref = await page.getByRole("link", { name: "Download issues (CSV)" }).getAttribute("href");
  const csv = await page.request.get(csvHref!);
  expect(csv.status()).toBe(200);
  expect(csv.headers()["content-type"]).toContain("text/csv");
  expect(await csv.text()).toContain("Severity,Category,Issue,URL,Details");

  // The crawl behind the audit.
  await page.getByRole("link", { name: "View crawled pages" }).click();
  await expect(page.getByRole("cell", { name: /Example Domain/ })).toBeVisible();

  // Score shows on the website page and the overview.
  await page.goto(websiteUrl);
  await expect(page.getByRole("heading", { name: "Top issues" })).toBeVisible();
  await page.goto(`${websiteUrl}/audits`);
  await expect(page.getByRole("cell", { name: "Completed" })).toBeVisible();
  await page.goto(workspaceBase);
  await expect(page.getByRole("heading", { name: "Site health" })).toBeVisible();

  // Jobs history.
  await page.goto(`${workspaceBase}/settings/jobs`);
  await expect(page.getByRole("row", { name: /Website crawl.*succeeded/i })).toBeVisible();
  await expect(page.getByRole("row", { name: /Audit analysis.*succeeded/i })).toBeVisible();
});

test("schedule automatic audits", async () => {
  await page.goto(`${websiteUrl}/audits`);
  await page.getByLabel("Automatic audits").selectOption("weekly");
  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(page.getByText("Audits will run weekly.")).toBeVisible();
  await expect(page.getByText(/^Next: /)).toBeVisible();
});

test("analyse a page against a keyword", async () => {
  test.skip(!!process.env.E2E_SKIP_NETWORK, "network-dependent");
  await page.goto(websiteUrl);
  await page.getByRole("link", { name: "On-page" }).click();
  await page.getByLabel("Target keyword").fill("example domain");
  await page.getByRole("button", { name: "Analyse page" }).click();
  await expect(page).toHaveURL(/\/onpage\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("img", { name: /On-page score: \d+ out of 100/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Search result preview" })).toBeVisible();
  await expect(page.getByText("Keyword in title")).toBeVisible();

  // Off-site URLs are refused.
  await page.goto(websiteUrl + "/onpage");
  await page.getByLabel("Page").fill("https://another-site.example/");
  await page.getByLabel("Target keyword").fill("anything");
  await page.getByRole("button", { name: "Analyse page" }).click();
  await expect(page.getByText("Enter a page on example.com")).toBeVisible();
});

test("store a PageSpeed API key encrypted, then remove it", async () => {
  await page.goto(`${workspaceBase}/settings/integrations`);
  const psi = page.locator("section").filter({ hasText: "Google PageSpeed Insights" });
  await expect(psi.getByText("Not connected")).toBeVisible();
  // The AI engine keys live on the same page, so stay inside the PageSpeed card.
  await psi.getByLabel("API key", { exact: true }).fill("AIzaSyE2E_test_key_abcdefghij1234");
  await psi.getByRole("button", { name: "Save key", exact: true }).click();
  await expect(psi.getByText(/Key saved/)).toBeVisible();
  await expect(psi.getByText("Connected …1234")).toBeVisible();
  // The key itself is never sent back to the browser.
  expect(await page.content()).not.toContain("AIzaSyE2E_test_key");
  page.once("dialog", (d) => d.accept());
  await psi.getByRole("button", { name: "Remove key", exact: true }).click();
  await expect(psi.getByText("Key removed.")).toBeVisible();
  await expect(psi.getByText("Not connected")).toBeVisible();
});
