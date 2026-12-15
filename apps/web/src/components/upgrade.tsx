import { Lock, Mail } from "lucide-react";
import type { ReactNode } from "react";
import { buttonClass, Card } from "@/components/ui";

/** The sections a plan without full access doesn't open, and what each one is for. */
export const PAID_SECTIONS = {
  "audit-details": {
    title: "The full audit",
    body: "See the exact pages behind every issue, why it matters and how to fix it, and download everything as a spreadsheet.",
  },
  onpage: {
    title: "On-page analysis",
    body: "Check any page against a target keyword and get a prioritised list of fixes.",
  },
  keywords: {
    title: "Keyword tracking",
    body: "Follow positions, clicks and impressions for the searches that matter to you.",
  },
  search: {
    title: "Search performance",
    body: "Clicks, queries and positions from Google Search Console, with trends.",
  },
  traffic: {
    title: "Traffic",
    body: "Sessions, sources and key events from Google Analytics.",
  },
  backlinks: {
    title: "Backlinks",
    body: "Find link opportunities, run campaigns and track every submission.",
  },
  ai: {
    title: "AI visibility",
    body: "See how AI assistants answer about your brand, who they cite instead, and what to fix.",
  },
  integrations: {
    title: "Integrations",
    body: "Connect Google Search Console, Google Analytics and your own API keys.",
  },
} as const;
export type PaidSection = keyof typeof PAID_SECTIONS;

const mailto = (email: string) =>
  `mailto:${email}?subject=${encodeURIComponent("Subscription enquiry")}`;

export function SalesLink({ email }: { email: string }) {
  return (
    <a href={mailto(email)} className="font-medium text-brand hover:underline">
      {email}
    </a>
  );
}

export function ContactSalesButton({
  email,
  variant = "primary",
}: {
  email: string;
  variant?: "primary" | "secondary";
}) {
  return (
    <a href={mailto(email)} className={buttonClass(variant)}>
      <Mail className="size-4" aria-hidden /> Contact sales
    </a>
  );
}

/** Shown in place of a page whose section the workspace's plan doesn't include. */
export function UpgradeNotice({
  section,
  planName,
  email,
}: {
  section: PaidSection;
  planName: string;
  email: string;
}) {
  const s = PAID_SECTIONS[section];
  return (
    <div className="flex flex-col items-center rounded-xl border border-dashed border-border-strong bg-surface-2 px-6 py-12 text-center">
      <div className="mb-3 grid size-11 place-items-center rounded-full bg-brand/10 text-brand">
        <Lock className="size-5" aria-hidden />
      </div>
      <h2 className="text-lg font-semibold">
        {s.title} is part of a paid plan
      </h2>
      <p className="mt-1 max-w-md text-sm text-muted">{s.body}</p>
      <p className="mt-3 max-w-md text-sm text-muted">
        Your {planName} plan includes a basic site audit. To subscribe, contact
        sales at <SalesLink email={email} />.
      </p>
      <div className="mt-5">
        <ContactSalesButton email={email} />
      </div>
    </div>
  );
}

/** A locked part inside a page that is otherwise open (the audit, the website overview, settings). */
export function UpgradeCard({
  title,
  email,
  children,
}: {
  title: string;
  email: string;
  children: ReactNode;
}) {
  return (
    <Card className="border-dashed border-border-strong bg-surface-2">
      <div className="flex flex-wrap items-center gap-4">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand/10 text-brand">
          <Lock className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="font-semibold">{title}</h2>
          <div className="mt-1 text-sm text-muted">{children}</div>
          <p className="mt-1 text-sm text-muted">
            To subscribe, contact sales at <SalesLink email={email} />.
          </p>
        </div>
        <ContactSalesButton email={email} />
      </div>
    </Card>
  );
}
