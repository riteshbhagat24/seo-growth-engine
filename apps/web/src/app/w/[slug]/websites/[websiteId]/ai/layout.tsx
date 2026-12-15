import { TabNav } from "@/components/tab-nav";

export default async function AiVisibilityLayout({ children, params }: LayoutProps<"/w/[slug]/websites/[websiteId]/ai">) {
  const { slug, websiteId } = await params;
  const base = `/w/${slug}/websites/${websiteId}/ai`;
  return (
    <div>
      <div className="mb-5 border-b border-border">
        <TabNav
          label="AI visibility sections"
          items={[
            { href: base, label: "Overview", exact: true },
            { href: `${base}/engines`, label: "Engines" },
            { href: `${base}/prompts`, label: "Prompts" },
            { href: `${base}/competitors`, label: "Competitors" },
            { href: `${base}/citations`, label: "Citations" },
            { href: `${base}/answers`, label: "Answers" },
            { href: `${base}/scans`, label: "Scans" },
            { href: `${base}/settings`, label: "Settings" }
          ]}
        />
      </div>
      {children}
    </div>
  );
}
