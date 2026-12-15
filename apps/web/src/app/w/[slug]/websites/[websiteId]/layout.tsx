import { notFound } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { AppError, getWebsite, isUuidLike } from "@sge/core";
import { SiteIcon } from "@/components/site-icon";
import { VerificationBadge } from "@/components/verification-badge";
import { db } from "@/lib/db";
import { currentActor, requireWorkspace } from "@/lib/session";

export default async function WebsiteLayout({ children, params }: LayoutProps<"/w/[slug]/websites/[websiteId]">) {
  const { slug, websiteId } = await params;
  if (!isUuidLike(websiteId)) notFound();
  const [actor, access] = await Promise.all([currentActor(), requireWorkspace(slug)]);
  const { website: w, client } = await getWebsite(db(), actor, access, websiteId).catch((e) => {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  });
  // Sections live in the sidebar (components/app-shell.tsx); this is the website's page header.
  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border pb-5 print:hidden">
        <SiteIcon
          slug={slug}
          websiteId={w.id}
          name={w.displayName ?? w.domain}
          className="size-11 rounded-xl bg-brand text-lg font-semibold text-brand-contrast shadow-card"
        />
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-semibold tracking-tight">{w.displayName ?? w.domain}</h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            <a href={`${w.url}/`} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 hover:text-foreground">
              {w.url.replace(/^https?:\/\//, "")}
              <ExternalLink className="size-3.5" aria-hidden />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
            {client && <span>· {client.name}</span>}
            <VerificationBadge status={w.verificationStatus} />
          </div>
        </div>
      </div>
      {children}
    </div>
  );
}
