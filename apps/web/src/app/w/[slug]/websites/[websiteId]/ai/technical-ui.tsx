import type { ReactNode } from "react";
import type { AiReadiness, ReadinessStatus } from "@sge/seo-rules";
import { Badge, cx } from "@/components/ui";

export const BAND_LABEL: Record<AiReadiness["band"], string> = { good: "Good", needs_work: "Needs work", poor: "Poor" };
export const BAND_TONE: Record<AiReadiness["band"], "success" | "warning" | "danger"> = { good: "success", needs_work: "warning", poor: "danger" };

const STATUS: Record<ReadinessStatus, { icon: string; label: string; cls: string }> = {
  pass: { icon: "✓", label: "Passed", cls: "bg-success/10 text-success" },
  warn: { icon: "!", label: "Could be better", cls: "bg-warning/10 text-warning" },
  fail: { icon: "✕", label: "Failed", cls: "bg-danger/10 text-danger" },
  skip: { icon: "–", label: "Not checked", cls: "bg-surface-2 text-subtle" }
};

/** Status mark with a text alternative (never colour alone). */
export function StatusMark({ status }: { status: ReadinessStatus }) {
  const s = STATUS[status];
  return (
    <span className={cx("inline-grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold", s.cls)} title={s.label}>
      <span aria-hidden>{s.icon}</span>
      <span className="sr-only">{s.label}</span>
    </span>
  );
}

export function AccessBadge({ allowed }: { allowed: boolean | null }) {
  return allowed === null ? <Badge>Unknown</Badge> : allowed ? <Badge tone="success">Allowed</Badge> : <Badge tone="danger">Blocked</Badge>;
}

export function Note({ children }: { children: ReactNode }) {
  return <p className="text-xs leading-relaxed text-subtle">{children}</p>;
}

export const points = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
