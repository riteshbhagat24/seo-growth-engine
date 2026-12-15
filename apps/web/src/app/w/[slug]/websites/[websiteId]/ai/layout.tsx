import { unreadAlertCount } from "@sge/geo";
import { TabNav } from "@/components/tab-nav";
import { db } from "@/lib/db";
import { currentActor, requireWorkspace } from "@/lib/session";

export default async function AiVisibilityLayout({ children, params }: LayoutProps<"/w/[slug]/websites/[websiteId]/ai">) {
  const { slug, websiteId } = await params;
  const base = `/w/${slug}/websites/${websiteId}/ai`;
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  // The tab badge is a nicety: a website this member can't see is handled by the page itself.
  const unread = await unreadAlertCount(db(), actor, access, websiteId).catch(() => 0);
  return (
    <div>
      <div className="mb-5 border-b border-border print:hidden">
        <TabNav
          label="AI visibility sections"
          items={[
            { href: base, label: "Overview", exact: true },
            { href: `${base}/engines`, label: "Engines" },
            { href: `${base}/prompts`, label: "Prompts" },
            { href: `${base}/competitors`, label: "Competitors" },
            { href: `${base}/citations`, label: "Citations" },
            { href: `${base}/answers`, label: "Answers" },
            { href: `${base}/ideas`, label: "Prompt ideas" },
            { href: `${base}/facts`, label: "Brand facts" },
            { href: `${base}/content`, label: "Content plan" },
            { href: `${base}/check`, label: "Content check" },
            { href: `${base}/readiness`, label: "AI readiness" },
            { href: `${base}/crawlers`, label: "AI crawlers" },
            { href: `${base}/traffic`, label: "AI traffic" },
            { href: `${base}/alerts`, label: "Alerts", badge: unread, badgeLabel: unread === 1 ? "unread alert" : "unread alerts" },
            { href: `${base}/reports`, label: "Reports" },
            { href: `${base}/scans`, label: "Scans" },
            { href: `${base}/settings`, label: "Settings" }
          ]}
        />
      </div>
      {children}
    </div>
  );
}
