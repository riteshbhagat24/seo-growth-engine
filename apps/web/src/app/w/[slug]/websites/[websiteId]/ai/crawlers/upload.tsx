"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createLogReader, sampleLog, type CrawlerSummary } from "@sge/geo/logs";
import { Alert, Button, cx } from "@/components/ui";
import { saveCrawlerLogAction } from "../technical-actions";

type State =
  | { phase: "idle" }
  | { phase: "reading"; name: string; read: number; total: number }
  | { phase: "saving"; name: string }
  | { phase: "error"; message: string };

const mb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(0.1, n / 1e6).toFixed(1)} MB`);

/** Reads a log file in the browser and returns the totals. Gzip files are unpacked on the fly. */
async function readFile(file: File, onProgress: (read: number) => void, signal: AbortSignal): Promise<CrawlerSummary> {
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  const gzip = head[0] === 0x1f && head[1] === 0x8b;
  let read = 0;
  const counter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, ctl) {
      read += chunk.byteLength;
      onProgress(read);
      ctl.enqueue(chunk);
    }
  });
  let bytes = file.stream().pipeThrough(counter) as ReadableStream<Uint8Array>;
  if (gzip) bytes = bytes.pipeThrough(new DecompressionStream("gzip") as unknown as TransformStream<Uint8Array, Uint8Array>);
  const text = bytes.pipeThrough(new TextDecoderStream("utf-8", { fatal: false }) as unknown as TransformStream<Uint8Array, string>);
  const reader = text.getReader();
  const log = createLogReader();
  try {
    for (;;) {
      if (signal.aborted) throw new DOMException("Stopped", "AbortError");
      const { done, value } = await reader.read();
      if (done) break;
      log.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return log.end();
}

export function LogUpload({ slug, websiteId }: { slug: string; websiteId: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);
  const [state, setState] = useState<State>({ phase: "idle" });
  const busy = state.phase === "reading" || state.phase === "saving";

  async function save(name: string, simulated: boolean, summary: CrawlerSummary) {
    if (!summary.requests) {
      setState({
        phase: "error",
        message: summary.lines
          ? `None of the ${summary.lines.toLocaleString("en-IN")} lines looked like a web request. Upload a raw access log (Apache, Nginx, IIS, Cloudflare or JSON lines).`
          : "The file is empty."
      });
      return;
    }
    setState({ phase: "saving", name });
    const r = await saveCrawlerLogAction(slug, websiteId, { name, simulated, summary });
    if (r.error || !r.id) {
      setState({ phase: "error", message: r.error ?? "Couldn't save the totals. Please try again." });
      return;
    }
    setState({ phase: "idle" });
    router.push(`/w/${slug}/websites/${websiteId}/ai/crawlers?log=${r.id}`);
    router.refresh();
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    const ctl = new AbortController();
    abort.current = ctl;
    setState({ phase: "reading", name: file.name, read: 0, total: file.size });
    let last = 0;
    try {
      const summary = await readFile(
        file,
        (read) => {
          // Re-render at most every 1% so huge logs stay smooth.
          if (read - last >= file.size / 100 || read === file.size) {
            last = read;
            setState({ phase: "reading", name: file.name, read, total: file.size });
          }
        },
        ctl.signal
      );
      await save(file.name.slice(0, 120), false, summary);
    } catch (e) {
      setState(
        (e as Error)?.name === "AbortError"
          ? { phase: "idle" }
          : { phase: "error", message: "The file couldn't be read. If it's compressed, use .gz (gzip); .zip isn't supported." }
      );
    } finally {
      abort.current = null;
      if (input.current) input.current.value = "";
    }
  }

  async function trySample() {
    const end = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const r = createLogReader();
    r.push(sampleLog(end));
    await save("Sample log (made-up data)", true, r.end());
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={input}
          id="crawler-log"
          type="file"
          className="sr-only"
          disabled={busy}
          onChange={(e) => void onFile(e.target.files?.[0])}
          aria-describedby="crawler-log-help"
        />
        <label
          htmlFor="crawler-log"
          className={cx(
            "inline-flex h-10 cursor-pointer items-center rounded-lg bg-brand px-4 text-sm font-medium text-brand-contrast shadow-card hover:opacity-90 focus-within:ring-2",
            busy && "pointer-events-none opacity-60"
          )}
        >
          Choose a log file
        </label>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => void trySample()}>
          Try a sample log
        </Button>
        {state.phase === "reading" && (
          <Button type="button" variant="ghost" onClick={() => abort.current?.abort()}>
            Stop
          </Button>
        )}
      </div>
      <p id="crawler-log-help" className="text-xs text-subtle">
        Apache, Nginx, IIS, Cloudflare or JSON-lines access logs, plain or .gz. The file is read in your browser: only totals per bot, day, status code and page are
        saved. IP addresses, user agents and the log lines themselves never leave your computer.
      </p>
      <div aria-live="polite">
        {state.phase === "reading" && (
          <div className="flex flex-col gap-1.5">
            <p className="text-sm">
              Reading <span className="font-medium">{state.name}</span>: {mb(state.read)} of {mb(state.total)}
            </p>
            <div className="h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={Math.round((state.read / Math.max(1, state.total)) * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Reading the log">
              <div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${(state.read / Math.max(1, state.total)) * 100}%` }} />
            </div>
          </div>
        )}
        {state.phase === "saving" && <p className="text-sm text-muted">Saving the totals for {state.name}…</p>}
        {state.phase === "error" && <Alert tone="error">{state.message}</Alert>}
      </div>
    </div>
  );
}
