import { notFound } from "next/navigation";
import { can, planAccess, salesEmail, UNLIMITED, usageSummary } from "@sge/core";
import { Badge, Card, PageHeader } from "@/components/ui";
import { ContactSalesButton, SalesLink } from "@/components/upgrade";
import { db } from "@/lib/db";
import { currentActor, requireWorkspace } from "@/lib/session";

const fmt = (n: number) => n.toLocaleString("en-IN");

export default async function UsagePage({ params }: PageProps<"/w/[slug]/settings/usage">) {
  const { slug } = await params;
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  if (!can(access.role, "plan.view")) notFound();
  const [summary, plan] = await Promise.all([usageSummary(db(), actor, access), planAccess(db(), actor, access)]);
  const email = salesEmail();

  return (
    <>
      <PageHeader
        title="Plan & usage"
        description="What this workspace's plan includes. To subscribe or change plan, contact sales."
        actions={<Badge>{summary.planName}</Badge>}
      />
      <Card className="mb-6 max-w-3xl">
        <div className="flex flex-wrap items-center gap-4">
          <div className="min-w-0 flex-1 basis-64">
            <h2 className="font-semibold">{plan.fullAccess ? "Change your plan" : "Subscribe to see more"}</h2>
            <p className="mt-1 text-sm text-muted">
              {plan.fullAccess
                ? "Every section is included in your plan."
                : `Your ${plan.planName} plan includes a basic site audit. A paid plan adds the pages behind every issue, keyword tracking, Google data, on-page analysis, backlink campaigns and AI visibility.`}{" "}
              Contact sales at <SalesLink email={email} />.
            </p>
          </div>
          <ContactSalesButton email={email} variant={plan.fullAccess ? "secondary" : "primary"} />
        </div>
      </Card>
      <Card className="max-w-3xl">
        <ul className="flex flex-col gap-5">
          {summary.lines.map((l) => {
            const unlimited = l.limit === UNLIMITED;
            const pct = unlimited || l.limit === 0 ? 0 : Math.min(100, Math.round((l.used / l.limit) * 100));
            const tone = pct >= 100 ? "bg-danger" : pct >= 80 ? "bg-accent" : "bg-brand";
            return (
              <li key={l.key}>
                <div className="flex justify-between text-sm">
                  <span className="font-medium">
                    {l.label}
                    {l.metered && <span className="ml-2 text-xs font-normal text-muted">resets monthly</span>}
                  </span>
                  <span className="text-muted">
                    {fmt(l.used)} / {unlimited ? "Unlimited" : l.limit === 0 ? "Not included" : fmt(l.limit)}
                  </span>
                </div>
                <div
                  className="mt-2 h-2 overflow-hidden rounded-full bg-background"
                  role="progressbar"
                  aria-label={l.label}
                  aria-valuenow={pct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div className={`h-full rounded-full ${tone}`} style={{ width: `${pct}%` }} />
                </div>
              </li>
            );
          })}
        </ul>
      </Card>
    </>
  );
}
