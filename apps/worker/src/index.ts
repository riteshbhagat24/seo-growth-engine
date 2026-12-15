import "dotenv/config";
import { hostname } from "node:os";
import { createDb, getPool } from "@sge/db";
import { serverEnv } from "@sge/config";
import { jobHandlers } from "@sge/core";
import { backlinkJobHandlers } from "@sge/backlinks";
import { geoJobHandlers } from "@sge/geo";
import { runTick } from "@sge/jobs";

/**
 * Worker entry point.
 *   pnpm --filter @sge/worker start   long-running (VPS / container)
 *   pnpm --filter @sge/worker once    one bounded batch, for cPanel cron
 *
 * WORKER_JOB_TYPES (comma-separated) limits the job types this worker claims, e.g. "backlinks.verify_browser" for a
 * machine that only adds browser checks to a deployment whose other jobs run elsewhere (Vercel cron).
 */
const ONCE = process.argv.includes("--once");
const BUDGET_MS = Number(process.env.WORKER_TICK_BUDGET_MS ?? 240_000); // < 5-minute cron interval
const IDLE_SLEEP_MS = 5_000;
const WORKER_ID = `${hostname()}:${process.pid}`;

function log(message: string, meta: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ at: new Date().toISOString(), service: "worker", worker: WORKER_ID, message, ...meta }));
}

async function main() {
  const env = serverEnv();
  if (!env.WORKER_DATABASE_URL) throw new Error("WORKER_DATABASE_URL is not configured");
  const workerDb = createDb(env.WORKER_DATABASE_URL);
  const appDb = createDb(env.APP_DATABASE_URL);
  // Backlink submissions through Playwright need Chromium on this host (`npx playwright install chromium`).
  // Set BACKLINKS_BROWSER=off where it isn't installed: browser jobs then wait for a worker that has it.
  const browser = process.env.BACKLINKS_BROWSER !== "off";
  const handlers = { ...jobHandlers({ psiApiKey: env.PSI_API_KEY }), ...backlinkJobHandlers({ browser, workerId: WORKER_ID }), ...geoJobHandlers() };
  const only = (process.env.WORKER_JOB_TYPES ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  const unknown = only.filter((t) => !(t in handlers));
  if (unknown.length) throw new Error(`WORKER_JOB_TYPES lists job types this worker can't run: ${unknown.join(", ")}`);
  const tick = () =>
    runTick({
      workerDb,
      appDb,
      handlers,
      workerId: WORKER_ID,
      budgetMs: BUDGET_MS,
      maxJobMs: 50_000,
      concurrency: Number(process.env.WORKER_CONCURRENCY ?? 4),
      perOrgConcurrency: 2,
      // Without a browser, leave browser jobs queued for a worker that has one (instead of failing them).
      types: only.length ? only : browser ? undefined : Object.keys(handlers),
      // A worker limited to some job types leaves recurring schedules to the main scheduler.
      runSchedules: only.length === 0,
      log
    });
  log("worker started", { mode: ONCE ? "once" : "daemon", budgetMs: BUDGET_MS, backlinkBrowser: browser, jobTypes: only.length ? only : "all" });

  const close = async () => {
    await getPool(env.WORKER_DATABASE_URL!).end();
    await getPool(env.APP_DATABASE_URL).end();
  };

  if (ONCE) {
    log("tick finished", { ...(await tick()) });
    await close();
    return;
  }

  let stopping = false;
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => (stopping = true));
  while (!stopping) {
    const r = await tick();
    if (r.claimed > 0) log("tick finished", { ...r });
    else await new Promise((res) => setTimeout(res, IDLE_SLEEP_MS));
  }
  await close();
  log("worker stopped");
}

main().catch((err) => {
  console.error(JSON.stringify({ service: "worker", message: "fatal", error: String(err) }));
  process.exit(1);
});
