import { cookies } from "next/headers";
import { LogOut } from "lucide-react";
import type { CSSProperties } from "react";
import { can, getProductSettings, listMyWorkspaces, listWebsites, ROLE_LABEL } from "@sge/core";
import { unreadAlertCounts } from "@sge/geo";
import { AppShell, type ShellNavItem } from "@/components/app-shell";
import { SignOutButton } from "@/components/sign-out-button";
import { db } from "@/lib/db";
import { workspacePlan } from "@/lib/plan";
import { currentActor, requireUser, requireWorkspace } from "@/lib/session";

/** Saved menu state: "1|seo|ai" = icon-only sidebar with the SEO and AI groups closed. */
function readNavCookie(raw: string | undefined) {
  if (!raw) return { collapsed: false, closed: null };
  const [c, ...keys] = raw.split("|");
  return { collapsed: c === "1", closed: keys.filter((k) => /^[a-z-]{1,24}$/.test(k)).slice(0, 20) };
}

export default async function WorkspaceLayout({ children, params }: LayoutProps<"/w/[slug]">) {
  const { slug } = await params;
  const user = await requireUser(`/w/${slug}`);
  const access = await requireWorkspace(slug);
  const actor = await currentActor();
  const plan = await workspacePlan(slug);
  const [workspaces, product, sites, unread, jar] = await Promise.all([
    listMyWorkspaces(db(), user.id),
    getProductSettings(db()),
    listWebsites(db(), actor, access),
    // The alert badge is a nicety: never let it break the page.
    plan.fullAccess ? unreadAlertCounts(db(), actor, access).catch(() => ({})) : {},
    cookies()
  ]);
  const ws = access.workspace;
  const r = access.role;
  const lastSite = jar.get("sge_site")?.value;
  const base = `/w/${slug}`;
  const theme = { "--brand": ws.branding.primary ?? product.primary, "--accent": ws.branding.accent ?? product.accent } as CSSProperties;

  const main: (ShellNavItem & { show: boolean })[] = [
    { href: base, label: "Dashboard", icon: "overview", exact: true, show: true },
    { href: `${base}/websites`, label: "Websites", icon: "websites", exact: true, show: true },
    { href: `${base}/clients`, label: "Clients", icon: "clients", show: ws.type === "agency" }
  ];
  const settings: (ShellNavItem & { show: boolean })[] = [
    { href: `${base}/settings`, label: "General", icon: "settings", exact: true, show: can(r, "workspace.update") || can(r, "branding.manage") },
    { href: `${base}/settings/members`, label: "Members", icon: "members", show: can(r, "members.view") },
    { href: `${base}/settings/integrations`, label: "Integrations", icon: "integrations", locked: !plan.fullAccess, show: can(r, "integrations.manage") },
    { href: `${base}/settings/jobs`, label: "Background jobs", icon: "jobs", show: can(r, "work.run") },
    { href: `${base}/settings/usage`, label: "Plan & usage", icon: "usage", show: can(r, "plan.view") },
    { href: `${base}/settings/audit`, label: "Audit log", icon: "audit", show: can(r, "audit.view") }
  ];
  const visible = (xs: (ShellNavItem & { show: boolean })[]) => xs.filter((x) => x.show).map(({ show: _s, ...x }) => x);

  return (
    <AppShell
      theme={theme}
      product={product.name}
      logoUrl={ws.branding.logoUrl ?? null}
      workspace={{ name: ws.name, slug: ws.slug, type: ws.type, initial: ws.name.slice(0, 1).toUpperCase() }}
      workspaces={workspaces.map((w) => ({ slug: w.slug, name: w.name, role: ROLE_LABEL[w.role], current: w.id === ws.id }))}
      main={visible(main)}
      settings={visible(settings)}
      websites={sites.map(({ website: w, clientName }) => ({ id: w.id, name: w.displayName ?? w.domain, domain: w.domain, client: clientName }))}
      canManageWebsites={can(r, "websites.manage")}
      paidLocked={!plan.fullAccess}
      unread={unread}
      nav={readNavCookie(jar.get("sge_nav")?.value)}
      lastSiteId={lastSite && /^[0-9a-f-]{36}$/i.test(lastSite) ? lastSite : null}
      user={{ name: user.name, email: user.email }}
      signOut={
        <SignOutButton className="rounded-lg p-1.5 text-muted hover:bg-surface hover:text-foreground">
          <LogOut className="size-4" aria-hidden />
        </SignOutButton>
      }
    >
      {children}
    </AppShell>
  );
}
