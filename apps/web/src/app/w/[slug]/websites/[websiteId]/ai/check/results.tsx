// Shared by the live editor (client) and saved checks (server): imports only
// the browser-safe draft module and plain UI pieces.
import type { CheckStatus, DraftResult } from "@sge/geo/draft";
import { STATUS_LABEL } from "@sge/geo/draft";
import { Badge, cx } from "@/components/ui";

const TONE: Record<CheckStatus, "success" | "warning" | "danger" | "neutral"> = { pass: "success", warn: "warning", fail: "danger", skip: "neutral" };

export function ScoreHeader({ result }: { result: DraftResult }) {
  const tone = result.score >= 80 ? "bg-success" : result.score >= 60 ? "bg-brand" : result.score >= 40 ? "bg-warning" : "bg-danger";
  return (
    <div>
      <div className="flex items-baseline gap-2">
        <span className="text-4xl font-semibold tracking-tight tabular-nums">{result.score}</span>
        <span className="text-sm text-muted">/ 100</span>
        <span className="ml-2 font-medium">{result.band}</span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-2" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={result.score} aria-label="Draft score">
        <div className={cx("h-full rounded-full", tone)} style={{ width: `${result.score}%` }} />
      </div>
      <p className="mt-2 text-xs text-muted">
        {result.stats.words.toLocaleString("en-US")} words · {result.stats.headings} headings ({result.stats.questionHeadings} questions) · {result.stats.listItems} list items ·{" "}
        {result.stats.links} links
      </p>
    </div>
  );
}

export function CheckList({ result }: { result: DraftResult }) {
  const order: Record<CheckStatus, number> = { fail: 0, warn: 1, pass: 2, skip: 3 };
  const checks = [...result.checks].sort((a, b) => order[a.status] - order[b.status] || b.weight - a.weight);
  return (
    <ul className="flex flex-col divide-y divide-border">
      {checks.map((c) => (
        <li key={c.id} className="py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">{c.label}</span>
            <span className="flex items-center gap-2 text-xs text-subtle">
              <Badge tone={TONE[c.status]}>{STATUS_LABEL[c.status]}</Badge>
              {c.status !== "skip" && (
                <span className="tabular-nums">
                  {Math.round(c.points * 10) / 10}/{c.weight}
                </span>
              )}
            </span>
          </div>
          <p className="mt-1 text-sm text-muted">{c.found}</p>
          {c.status !== "pass" && c.fix && (
            <p className="mt-1 text-sm">
              <span className="font-medium">Fix: </span>
              {c.fix}
            </p>
          )}
          {c.status !== "pass" && c.why && <p className="mt-0.5 text-xs text-subtle">{c.why}</p>}
        </li>
      ))}
    </ul>
  );
}

export function FactList({ result }: { result: DraftResult }) {
  if (!result.facts.total) return <p className="text-sm text-muted">Add brand facts on the Brand facts page to check which ones this draft states.</p>;
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="text-muted">
        States {result.facts.included.length} of {result.facts.total} brand facts.
      </p>
      {result.facts.missing.length > 0 && (
        <div>
          <h4 className="text-xs font-medium text-muted">Not in the draft</h4>
          <ul className="mt-1 list-disc pl-5">
            {result.facts.missing.slice(0, 12).map((f) => (
              <li key={f.id}>{f.fact}</li>
            ))}
          </ul>
          {result.facts.missing.length > 12 && <p className="mt-1 text-xs text-subtle">and {result.facts.missing.length - 12} more</p>}
        </div>
      )}
      {result.facts.included.length > 0 && (
        <div>
          <h4 className="text-xs font-medium text-muted">In the draft</h4>
          <ul className="mt-1 list-disc pl-5">
            {result.facts.included.map((f) => (
              <li key={f.id}>
                {f.fact} <span className="text-xs text-subtle">({f.matched.join(", ")})</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
