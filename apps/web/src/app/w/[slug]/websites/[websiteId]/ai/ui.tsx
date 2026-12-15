import Link from "next/link";
import type { ReactNode } from "react";
import { Bot } from "lucide-react";
import { ENGINE_COLORS, ENGINES, roundAway, type EngineId, type ScanRow } from "@sge/geo";
import { Badge, cx, EmptyState, LinkButton } from "@/components/ui";

export const pct = (v: number | null | undefined) => (v === null || v === undefined ? "–" : `${Math.round(v * 100)}%`);
export const rank = (v: number | null | undefined) => (v === null || v === undefined ? "–" : `#${v.toFixed(1).replace(/\.0$/, "")}`);
export const usd = (v: number | string | null | undefined) => {
  const n = Number(v ?? 0);
  return n > 0 && n < 0.01 ? "<$0.01" : `$${n.toFixed(2)}`;
};
export const scanDate = (d: Date | string) =>
  new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
export const isoDay = (d: Date | string) => new Date(d).toISOString().slice(0, 10);

/** Change in percentage points, with an arrow (never colour alone). */
export function PointsChange({ current, previous, invert = false }: { current: number | null; previous: number | null | undefined; invert?: boolean }) {
  if (current === null || previous === null || previous === undefined) return null;
  const pts = roundAway((current - previous) * 100);
  if (pts === 0) return <span className="text-xs text-subtle">no change</span>;
  const good = invert ? pts < 0 : pts > 0;
  return (
    <span className={cx("inline-flex items-center gap-0.5 text-xs font-medium", good ? "text-success" : "text-danger")}>
      <span aria-hidden>{pts > 0 ? "↑" : "↓"}</span>
      <span className="sr-only">{pts > 0 ? "up" : "down"}</span>
      {Math.abs(pts)} pts
    </span>
  );
}

/** Change in average rank (lower is better). */
export function RankChange({ current, previous }: { current: number | null; previous: number | null | undefined }) {
  if (current === null || previous === null || previous === undefined) return null;
  const d = roundAway((current - previous) * 10) / 10;
  if (d === 0) return <span className="text-xs text-subtle">no change</span>;
  const better = d < 0;
  return (
    <span className={cx("inline-flex items-center gap-0.5 text-xs font-medium", better ? "text-success" : "text-danger")}>
      <span aria-hidden>{better ? "↑" : "↓"}</span>
      <span className="sr-only">{better ? "better" : "worse"}</span>
      {Math.abs(d).toFixed(1)}
    </span>
  );
}

export function EngineName({ engine }: { engine: EngineId }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="size-2.5 shrink-0 rounded-full" style={{ background: ENGINE_COLORS[engine] }} aria-hidden />
      {ENGINES[engine]?.label ?? engine}
    </span>
  );
}

/** Horizontal share bar with the value as text. */
export function Meter({ value, label }: { value: number | null; label?: string }) {
  return (
    <span className="inline-flex w-full items-center gap-2">
      <span className="relative h-2 min-w-12 flex-1 overflow-hidden rounded-full bg-surface-2" aria-hidden>
        <span className="absolute inset-y-0 left-0 rounded-full bg-brand" style={{ width: `${Math.round((value ?? 0) * 100)}%` }} />
      </span>
      <span className="w-10 text-right tabular-nums">{pct(value)}</span>
      {label && <span className="sr-only">{label}</span>}
    </span>
  );
}

export function SimulatedBadge({ show }: { show: boolean }) {
  return show ? <Badge tone="warning">Simulated data</Badge> : null;
}

/** Scan picker: links that keep the current page and set ?scan=. */
export function ScanPicker({ scans, current, path, extra = "" }: { scans: ScanRow[]; current: string; path: string; extra?: string }) {
  if (scans.length < 2) return null;
  return (
    <details className="relative">
      <summary className="cursor-pointer list-none rounded-lg border border-border-strong bg-surface px-3 py-1.5 text-sm shadow-card hover:bg-surface-2">
        Scan: {scanDate(scans.find((s) => s.id === current)?.created_at ?? new Date())} ▾
      </summary>
      <ul className="absolute right-0 z-10 mt-1 max-h-72 w-64 overflow-auto rounded-lg border border-border bg-surface p-1 text-sm shadow-card">
        {scans.map((s) => (
          <li key={s.id}>
            <Link
              href={`${path}?scan=${s.id}${extra}`}
              aria-current={s.id === current ? "true" : undefined}
              className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-surface-2 aria-[current=true]:font-medium"
            >
              <span>{scanDate(s.created_at)}</span>
              <span className="text-xs text-subtle">
                {s.simulated ? "simulated" : s.trigger === "schedule" ? "scheduled" : ""}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function ReportHeader({ title, description, children }: { title: string; description?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-lg font-semibold">{title}</h2>
        {description && <p className="mt-0.5 max-w-3xl text-sm text-muted">{description}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

/** Shown on report pages before the first scan has answers. */
export function NoScanYet({ base, hasSettings }: { base: string; hasSettings: boolean }) {
  return (
    <EmptyState
      icon={<Bot className="size-5" />}
      title={hasSettings ? "No answers yet" : "Set up AI visibility tracking"}
      action={<LinkButton href={hasSettings ? `${base}/scans` : `${base}/settings`}>{hasSettings ? "Go to scans" : "Set up tracking"}</LinkButton>}
    >
      {hasSettings
        ? "Run a scan to ask the AI engines your prompts. Results show up here once the first answers are scored."
        : "Tell us the brand, competitors and the questions buyers ask AI assistants. Then we ask ChatGPT, Claude, Gemini and Perplexity and track how often you're recommended."}
    </EmptyState>
  );
}

export const STAGE_LABELS: Record<string, string> = {
  discovery: "Discovery",
  consideration: "Consideration",
  comparison: "Comparison",
  brand: "Brand"
};
