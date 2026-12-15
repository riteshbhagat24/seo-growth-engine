import { EngineError } from "./types";

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
  });

/**
 * POST JSON and return the parsed reply. Retries once on a rate limit or server
 * error (honouring a short Retry-After); the job queue retries anything longer.
 */
export async function postJson(url: string, { headers = {}, body, signal }: { headers?: Record<string, string>; body: unknown; signal: AbortSignal }): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal });
    } catch (err) {
      if (signal.aborted) throw new EngineError("The engine took too long to answer", 0, true);
      if (attempt < 1) {
        await sleep(2000, signal);
        continue;
      }
      throw new EngineError(`Network error: ${(err as Error).message}`, 0, true);
    }
    const text = await res.text();
    if (res.ok) {
      try {
        return JSON.parse(text);
      } catch {
        throw new EngineError("The provider returned a reply that is not JSON", res.status, true);
      }
    }
    const retryable = res.status === 429 || res.status >= 500;
    const after = Number(res.headers.get("retry-after"));
    if (retryable && attempt < 1 && (!Number.isFinite(after) || after <= 5)) {
      await sleep(Number.isFinite(after) && after > 0 ? after * 1000 : 2000, signal);
      continue;
    }
    throw new EngineError(`HTTP ${res.status}: ${providerMessage(text)}`, res.status, retryable);
  }
}

function providerMessage(text: string): string {
  try {
    const data = JSON.parse(text);
    const err = Array.isArray(data) ? data[0]?.error : data.error;
    return String((typeof err === "string" ? err : err?.message) || data.message || text).slice(0, 300);
  } catch {
    return text.slice(0, 300);
  }
}
