"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import {
  Activity,
  Bell,
  Bot,
  Building2,
  ChartColumn,
  Check,
  ChevronRight,
  ChevronsUpDown,
  CreditCard,
  Globe,
  House,
  LayoutDashboard,
  Link2,
  Lock,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  PenLine,
  Plug,
  ScrollText,
  Search,
  Settings,
  Settings2,
  Sparkles,
  Users,
  X,
  type LucideIcon
} from "lucide-react";
import { BrandLogo, BrandMark } from "@/components/brand";
import { SiteIcon } from "@/components/site-icon";

const WS_ICONS = {
  overview: House,
  websites: Globe,
  clients: Building2,
  settings: Settings,
  members: Users,
  jobs: Activity,
  integrations: Plug,
  usage: CreditCard,
  audit: ScrollText
} satisfies Record<string, LucideIcon>;
export type NavIcon = keyof typeof WS_ICONS;

export interface ShellNavItem {
  href: string;
  label: string;
  icon: NavIcon;
  /** Match only the exact path (for "Dashboard"). */
  exact?: boolean;
  /** The workspace's plan doesn't include it: shown with a lock. */
  locked?: boolean;
}

export interface ShellWebsite {
  id: string;
  name: string;
  domain: string;
  client: string | null;
}

export interface ShellProps {
  theme: CSSProperties;
  product: string;
  logoUrl: string | null;
  workspace: { name: string; slug: string; type: string; initial: string };
  workspaces: { slug: string; name: string; role: string; current: boolean }[];
  main: ShellNavItem[];
  settings: ShellNavItem[];
  /** Websites this member can see, for the website menu and switcher. */
  websites: ShellWebsite[];
  /** The website opened last (cookie), so workspace pages show its menu. */
  lastSiteId: string | null;
  canManageWebsites: boolean;
  /** The workspace's plan opens only the basic audit: every other website section shows a lock. */
  paidLocked: boolean;
  /** Unread AI visibility alerts per website id. */
  unread: Record<string, number>;
  /** Saved menu state (cookie): icon-only sidebar, and groups the member closed (null: never set). */
  nav: { collapsed: boolean; closed: string[] | null };
  user: { name: string; email: string };
  signOut: ReactNode;
  children: ReactNode;
}

/* ───────────────────────────── Website menu ───────────────────────────── */

interface Leaf {
  /** Path after the website's base URL ("" is the website overview). */
  path: string;
  label: string;
  exact?: boolean;
  /** Other path prefixes that belong to this item (detail pages). */
  also?: string[];
  badge?: "alerts";
  /** Only for members who can manage websites. */
  manage?: boolean;
  /** Open on every plan (the rest of the website menu needs a paid plan). */
  free?: boolean;
}

interface Group {
  key: string;
  label: string;
  icon: LucideIcon;
  items: Leaf[];
}

const WEBSITE_HOME: Leaf = { path: "", label: "Overview", exact: true, free: true };

const WEBSITE_GROUPS: Group[] = [
  {
    key: "seo",
    label: "SEO",
    icon: Search,
    items: [
      { path: "/audits", label: "Site audit", also: ["/crawls"], free: true },
      { path: "/onpage", label: "On-page" },
      { path: "/keywords", label: "Keywords" }
    ]
  },
  {
    key: "analytics",
    label: "Analytics",
    icon: ChartColumn,
    items: [
      { path: "/search", label: "Search performance" },
      { path: "/traffic", label: "Traffic" }
    ]
  },
  {
    key: "backlinks",
    label: "Backlinks",
    icon: Link2,
    items: [
      {
        path: "/backlinks",
        label: "Campaigns",
        exact: true,
        also: ["/backlinks/campaigns"]
      },
      { path: "/backlinks/approvals", label: "Approvals" },
      { path: "/backlinks/tasks", label: "Tasks" },
      { path: "/backlinks/outreach", label: "Outreach" },
      { path: "/backlinks/profile", label: "Business profile" },
      { path: "/backlinks/settings", label: "Automation & destinations" }
    ]
  },
  {
    key: "ai",
    label: "AI visibility",
    icon: Sparkles,
    items: [
      { path: "/ai", label: "Overview", exact: true },
      { path: "/ai/engines", label: "Engines" },
      { path: "/ai/prompts", label: "Prompts" },
      { path: "/ai/competitors", label: "Competitors" },
      { path: "/ai/citations", label: "Citations" },
      { path: "/ai/answers", label: "Answers" }
    ]
  },
  {
    key: "ai-content",
    label: "AI content",
    icon: PenLine,
    items: [
      { path: "/ai/ideas", label: "Prompt ideas" },
      { path: "/ai/facts", label: "Brand facts" },
      { path: "/ai/content", label: "Content plan" },
      { path: "/ai/check", label: "Content check" }
    ]
  },
  {
    key: "ai-technical",
    label: "AI technical",
    icon: Bot,
    items: [
      { path: "/ai/readiness", label: "AI readiness" },
      { path: "/ai/crawlers", label: "AI crawlers" },
      { path: "/ai/traffic", label: "AI traffic" }
    ]
  },
  {
    key: "ai-reports",
    label: "Reports & alerts",
    icon: Bell,
    items: [
      { path: "/ai/alerts", label: "Alerts", badge: "alerts" },
      { path: "/ai/reports", label: "Reports" },
      { path: "/ai/scans", label: "Scans" }
    ]
  },
  {
    key: "site-settings",
    label: "Settings",
    icon: Settings,
    items: [
      { path: "/settings", label: "Website", manage: true, free: true },
      { path: "/ai/settings", label: "AI tracking" }
    ]
  }
];

const WORKSPACE_GROUP = "workspace";
const COOKIE = "sge_nav";
const SITE_COOKIE = "sge_site";

const matches = (path: string, href: string, exact?: boolean) => (exact ? path === href : path === href || path.startsWith(`${href}/`));
const leafActive = (path: string, base: string, leaf: Leaf) => matches(path, base + leaf.path, leaf.exact) || !!leaf.also?.some((a) => matches(path, base + a));

function saveNav(collapsed: boolean, closed: Set<string>) {
  // Not sensitive: which menu groups are closed, so the server renders the same menu next time.
  document.cookie = `${COOKIE}=${[collapsed ? "1" : "0", ...closed].join("|")}; path=/; max-age=31536000; samesite=lax`;
}

/** Closes the <details> dropdown a link sits in (the sidebar stays mounted across pages). */
function closeDropdown(e: MouseEvent<HTMLElement>) {
  e.currentTarget.closest("details")?.removeAttribute("open");
}

/** Scrolls the menu so the current page's link is visible (only the menu scrolls, never the page). */
function revealCurrent(root: HTMLElement | null) {
  const links = root?.querySelectorAll<HTMLElement>('nav [aria-current="page"]');
  const el = links?.[links.length - 1];
  const box = el?.closest<HTMLElement>("[data-scroll]");
  if (!el || !box) return;
  const r = el.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  if (r.top < b.top || r.bottom > b.bottom) box.scrollTop += r.top - b.top - b.height / 3;
}

/* ───────────────────────────── Small pieces ───────────────────────────── */

function Badge({ n, label }: { n: number; label: string }) {
  return (
    <span className="ml-auto inline-grid min-w-5 place-items-center rounded-full bg-danger px-1.5 text-[11px] leading-5 font-semibold text-white">
      {n > 99 ? "99+" : n}
      <span className="sr-only"> {label}</span>
    </span>
  );
}

/** Collapsed sidebar: a panel beside an icon, shown on hover or keyboard focus. */
function Flyout({ trigger, children }: { trigger: ReactNode; children: ReactNode }) {
  return (
    <div className="group/fly relative">
      {trigger}
      <div className="invisible absolute top-0 left-full z-50 pl-2 opacity-0 transition-opacity group-focus-within/fly:visible group-focus-within/fly:opacity-100 group-hover/fly:visible group-hover/fly:opacity-100">
        <div className="min-w-48 rounded-xl border border-border bg-surface p-1.5 shadow-pop">{children}</div>
      </div>
    </div>
  );
}

const topLinkClass =
  "group/top flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-semibold text-foreground transition hover:bg-surface-2 aria-[current=page]:bg-brand/10 aria-[current=page]:text-brand";
const iconOnlyClass =
  "grid size-10 place-items-center rounded-lg text-muted transition hover:bg-surface-2 hover:text-foreground aria-[current=page]:bg-brand/10 aria-[current=page]:text-brand data-[active=true]:bg-brand/10 data-[active=true]:text-brand";
const subLinkClass =
  "relative flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] text-muted transition before:absolute before:top-1.5 before:bottom-1.5 before:-left-[11px] before:w-0.5 before:rounded-full hover:bg-surface-2 hover:text-foreground aria-[current=page]:bg-brand/10 aria-[current=page]:font-medium aria-[current=page]:text-brand aria-[current=page]:before:bg-brand";
const flyLinkClass =
  "flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm text-muted hover:bg-surface-2 hover:text-foreground aria-[current=page]:bg-brand/10 aria-[current=page]:font-medium aria-[current=page]:text-brand";

function TopLink(props: { href: string; label: string; icon: LucideIcon; active: boolean; collapsed: boolean; onNavigate: () => void }) {
  const Icon = props.icon;
  if (props.collapsed) {
    return (
      <Flyout
        trigger={
          <Link href={props.href} onClick={props.onNavigate} aria-current={props.active ? "page" : undefined} aria-label={props.label} className={iconOnlyClass}>
            <Icon className="size-[18px]" aria-hidden strokeWidth={1.8} />
          </Link>
        }
      >
        <p className="px-2.5 py-1 text-sm font-semibold">{props.label}</p>
      </Flyout>
    );
  }
  return (
    <Link href={props.href} onClick={props.onNavigate} aria-current={props.active ? "page" : undefined} className={topLinkClass}>
      <Icon className="size-[18px] shrink-0 text-muted group-aria-[current=page]/top:text-brand" aria-hidden strokeWidth={1.8} />
      <span className="truncate">{props.label}</span>
    </Link>
  );
}

interface ResolvedLeaf {
  href: string;
  label: string;
  active: boolean;
  badge: number;
  locked?: boolean;
}

function LockMark({ className = "" }: { className?: string }) {
  return (
    <span className={`ml-auto inline-flex shrink-0 text-subtle ${className}`}>
      <Lock className="size-3.5" aria-hidden />
      <span className="sr-only"> (paid plan)</span>
    </span>
  );
}

function MenuGroup(props: {
  id: string;
  label: string;
  icon: LucideIcon;
  leaves: ResolvedLeaf[];
  open: boolean;
  collapsed: boolean;
  onToggle: () => void;
  onNavigate: () => void;
}) {
  const Icon = props.icon;
  const active = props.leaves.some((l) => l.active);
  const badge = props.leaves.reduce((n, l) => n + l.badge, 0);
  const links = (cls: string) =>
    props.leaves.map((l) => (
      <Link key={l.href} href={l.href} onClick={props.onNavigate} aria-current={l.active ? "page" : undefined} className={cls}>
        <span className="truncate">{l.label}</span>
        {l.badge > 0 && <Badge n={l.badge} label={l.badge === 1 ? "unread alert" : "unread alerts"} />}
        {l.locked && <LockMark />}
      </Link>
    ));
  const allLocked = props.leaves.every((l) => l.locked);

  if (props.collapsed) {
    return (
      <Flyout
        trigger={
          <Link href={props.leaves[0]!.href} onClick={props.onNavigate} aria-label={props.label} data-active={active} className={`${iconOnlyClass} relative`}>
            <Icon className="size-[18px]" aria-hidden strokeWidth={1.8} />
            {badge > 0 && <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-danger" aria-hidden />}
          </Link>
        }
      >
        <p className="px-2.5 pt-1 pb-1.5 text-xs font-semibold tracking-wide text-subtle uppercase">{props.label}</p>
        <div className="flex flex-col gap-px">{links(flyLinkClass)}</div>
      </Flyout>
    );
  }

  return (
    <div>
      <button
        type="button"
        onClick={props.onToggle}
        aria-expanded={props.open}
        aria-controls={props.id}
        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm font-semibold text-foreground transition hover:bg-surface-2"
      >
        <Icon className={`size-[18px] shrink-0 ${active ? "text-brand" : "text-muted"}`} aria-hidden strokeWidth={1.8} />
        <span className="min-w-0 flex-1 truncate">{props.label}</span>
        {!props.open && badge > 0 && <Badge n={badge} label={badge === 1 ? "unread alert" : "unread alerts"} />}
        {allLocked && <LockMark className="ml-0" />}
        <ChevronRight className={`size-4 shrink-0 text-subtle transition-transform ${props.open ? "rotate-90" : ""}`} aria-hidden />
      </button>
      {props.open && (
        <div id={props.id} className="mt-0.5 mb-1 ml-[19px] flex flex-col gap-px border-l border-border pl-2.5">
          {links(subLinkClass)}
        </div>
      )}
    </div>
  );
}

/* ───────────────────────────────── Shell ──────────────────────────────── */

export function AppShell(p: ShellProps) {
  const path = usePathname();
  const asideRef = useRef<HTMLElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const [drawer, setDrawer] = useState(false);
  const closeDrawer = () => setDrawer(false);

  const wsBase = `/w/${p.workspace.slug}`;
  const siteId = path.match(/^\/w\/[^/]+\/websites\/([^/]+)/)?.[1];
  /** The website whose page is open, if any. */
  const inSite = p.websites.find((w) => w.id === siteId) ?? null;
  // The full menu shows on every page: the open website, else the one opened last, else the first.
  const site = inSite ?? p.websites.find((w) => w.id === p.lastSiteId) ?? p.websites[0] ?? null;
  const siteBase = site ? `${wsBase}/websites/${site.id}` : "";

  const groups = WEBSITE_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((i) => !i.manage || p.canManageWebsites)
  })).filter((g) => g.items.length > 0);
  const resolve = (leaf: Leaf): ResolvedLeaf => ({
    href: siteBase + leaf.path,
    label: leaf.label,
    active: !!inSite && leafActive(path, siteBase, leaf),
    badge: leaf.badge === "alerts" && site ? (p.unread[site.id] ?? 0) : 0,
    locked: p.paidLocked && !leaf.free
  });
  const homeActive = !!inSite && leafActive(path, siteBase, WEBSITE_HOME);
  const activeGroup = inSite ? groups.find((g) => g.items.some((i) => leafActive(path, siteBase, i))) : undefined;
  const activeLeaf = activeGroup?.items.find((i) => leafActive(path, siteBase, i));
  const settingsActive = p.settings.find((i) => matches(path, i.href, i.exact));
  const activeKey = activeGroup?.key ?? (settingsActive ? WORKSPACE_GROUP : null);

  const [collapsed, setCollapsed] = useState(p.nav.collapsed);
  const [closed, setClosed] = useState<Set<string>>(() => {
    const s = new Set(p.nav.closed ?? (site ? [WORKSPACE_GROUP] : []));
    if (activeKey) s.delete(activeKey);
    return s;
  });
  // Opening a page inside a closed group opens that group (derived state, set during render).
  const [seenKey, setSeenKey] = useState(activeKey);
  if (activeKey !== seenKey) {
    setSeenKey(activeKey);
    if (activeKey && closed.has(activeKey)) {
      const next = new Set(closed);
      next.delete(activeKey);
      setClosed(next);
    }
  }

  const toggleGroup = (key: string) => {
    const next = new Set(closed);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setClosed(next);
    saveNav(collapsed, next);
  };
  const toggleCollapsed = () => {
    setCollapsed(!collapsed);
    saveNav(!collapsed, closed);
  };

  // "[" shows or hides the menu labels, like many editors (ignored while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "[" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      setCollapsed(!collapsed);
      saveNav(!collapsed, closed);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Long menus: keep the open page in view inside the sidebar (and the phone drawer when it opens).
  useEffect(() => revealCurrent(asideRef.current), [path]);
  useEffect(() => {
    if (drawer) revealCurrent(drawerRef.current);
  }, [drawer]);

  // Remember the website opened last, so the Dashboard and other workspace pages show its menu.
  const inSiteId = inSite?.id;
  useEffect(() => {
    if (inSiteId) document.cookie = `${SITE_COOKIE}=${inSiteId}; path=/; max-age=31536000; samesite=lax`;
  }, [inSiteId]);

  // Switching website keeps the section you are in (detail pages fall back to their list).
  const switchHref = (id: string) => `${wsBase}/websites/${id}${homeActive ? "" : (activeLeaf?.path ?? "")}`;

  const crumbs: { label: string; href?: string }[] = inSite
    ? [
        { label: site.name, href: siteBase },
        ...(homeActive ? [{ label: "Overview" }] : []),
        ...(activeGroup ? [{ label: activeGroup.label }] : []),
        ...(activeLeaf ? [{ label: activeLeaf.label }] : [])
      ]
    : settingsActive
      ? [{ label: "Workspace settings" }, { label: settingsActive.label }]
      : p.main
          .filter((i) => matches(path, i.href, i.exact))
          .slice(0, 1)
          .map((i) => ({ label: i.label }));

  const renderSidebar = (c: boolean, inDrawer: boolean) => (
    <div className="flex h-full flex-col">
      {/* Brand and collapse button (pinned) */}
      <div className={`flex shrink-0 items-center gap-2 pt-4 pb-4 ${c ? "flex-col px-2" : "justify-between px-3"} ${inDrawer ? "pr-11" : ""}`}>
        <Link href={wsBase} className="flex min-w-0 items-center gap-2.5 px-1.5 font-semibold" onClick={closeDrawer} aria-label={c ? p.product : undefined}>
          {p.logoUrl ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element -- arbitrary https logo URLs */}
              <img src={p.logoUrl} alt="" className={c ? "size-8 object-contain" : "h-7 w-auto max-w-[120px] object-contain"} />
              {!c && <span className="truncate text-[15px] tracking-tight">{p.product}</span>}
            </>
          ) : c ? (
            <BrandMark className="size-8 shrink-0" />
          ) : (
            <BrandLogo alt={p.product} className="h-6 w-auto shrink-0" />
          )}
        </Link>
        {!inDrawer && (
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label={c ? "Expand sidebar" : "Collapse sidebar"}
            title={`${c ? "Expand" : "Collapse"} sidebar ( [ )`}
            className="rounded-lg p-1.5 text-subtle transition hover:bg-surface-2 hover:text-foreground"
          >
            {c ? <PanelLeftOpen className="size-[18px]" aria-hidden /> : <PanelLeftClose className="size-[18px]" aria-hidden />}
          </button>
        )}
      </div>

      {/* Everything between the brand and the account card scrolls */}
      <div data-scroll="" className={`flex min-h-0 flex-1 flex-col gap-4 pb-4 ${c ? "items-center px-2" : "overflow-y-auto px-3"}`}>
        {/* Workspace switcher */}
        <details className={`group relative shrink-0 ${c ? "" : "w-full"}`}>
          <summary
            className={
              c
                ? "grid size-10 cursor-pointer list-none place-items-center rounded-lg border border-border bg-surface text-sm font-semibold shadow-card hover:bg-surface-2 [&::-webkit-details-marker]:hidden"
                : "flex cursor-pointer list-none items-center gap-2.5 rounded-lg border border-border bg-surface px-2.5 py-2 text-sm shadow-card hover:bg-surface-2 [&::-webkit-details-marker]:hidden"
            }
            aria-label={c ? `Workspace: ${p.workspace.name}` : undefined}
          >
            {c ? (
              p.workspace.initial
            ) : (
              <>
                <span className="grid size-7 shrink-0 place-items-center rounded-md bg-accent/15 text-xs font-semibold text-foreground">{p.workspace.initial}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{p.workspace.name}</span>
                  <span className="block text-xs text-subtle">{p.workspace.type === "agency" ? "Agency workspace" : "Personal workspace"}</span>
                </span>
                <ChevronsUpDown className="size-4 text-subtle" aria-hidden />
              </>
            )}
          </summary>
          <div className={`absolute z-40 rounded-xl border border-border bg-surface p-1.5 shadow-pop ${c ? "top-0 left-full ml-2 w-64" : "inset-x-0 mt-1"}`}>
            <p className="px-2 py-1 text-[11px] font-medium tracking-wider text-subtle uppercase">Switch workspace</p>
            {p.workspaces.map((w) => (
              <Link
                key={w.slug}
                href={`/w/${w.slug}`}
                onClick={(e) => {
                  closeDropdown(e);
                  closeDrawer();
                }}
                aria-current={w.current ? "page" : undefined}
                className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-2"
              >
                <span className="min-w-0 flex-1 truncate">{w.name}</span>
                <span className="text-xs text-subtle">{w.role}</span>
                {w.current && <Check className="size-4 text-brand" aria-hidden />}
              </Link>
            ))}
            <Link
              href="/workspaces/new"
              onClick={(e) => {
                closeDropdown(e);
                closeDrawer();
              }}
              className="mt-1 block border-t border-border px-2 pt-2 pb-1 text-sm text-brand hover:underline"
            >
              + New agency workspace
            </Link>
          </div>
        </details>

        {/* Workspace menu */}
        <nav className={`flex flex-col gap-0.5 ${c ? "items-center" : "w-full"}`} aria-label="Main">
          {p.main.map((i) => (
            <TopLink key={i.href} href={i.href} label={i.label} icon={WS_ICONS[i.icon]} active={matches(path, i.href, i.exact)} collapsed={c} onNavigate={closeDrawer} />
          ))}
        </nav>

        {/* Website menu */}
        {site && (
          <div className={`flex flex-col gap-2 border-t border-border pt-4 ${c ? "items-center" : "w-full"}`}>
            {!c && <p className="px-2.5 text-[11px] font-medium tracking-wider text-subtle uppercase">Website</p>}
            <details className={`group relative ${c ? "" : "w-full"}`}>
              <summary
                className={
                  c
                    ? "block size-10 cursor-pointer list-none rounded-lg shadow-card hover:opacity-90 [&::-webkit-details-marker]:hidden"
                    : "flex cursor-pointer list-none items-center gap-2.5 rounded-lg border border-border bg-surface px-2.5 py-2 text-sm shadow-card hover:bg-surface-2 [&::-webkit-details-marker]:hidden"
                }
                aria-label={c ? `Website: ${site.name}` : undefined}
              >
                {c ? (
                  <SiteIcon
                    slug={p.workspace.slug}
                    websiteId={site.id}
                    name={site.name}
                    className="size-10 rounded-lg bg-brand text-sm font-semibold text-brand-contrast"
                  />
                ) : (
                  <>
                    <SiteIcon
                      slug={p.workspace.slug}
                      websiteId={site.id}
                      name={site.name}
                      className="size-7 rounded-md bg-brand text-xs font-semibold text-brand-contrast"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{site.name}</span>
                      <span className="block truncate text-xs text-subtle">{site.domain}</span>
                    </span>
                    <ChevronsUpDown className="size-4 text-subtle" aria-hidden />
                  </>
                )}
              </summary>
              <div className={`absolute z-40 rounded-xl border border-border bg-surface p-1.5 shadow-pop ${c ? "top-0 left-full ml-2 w-72" : "inset-x-0 mt-1"}`}>
                <p className="px-2 py-1 text-[11px] font-medium tracking-wider text-subtle uppercase">Switch website</p>
                <div className="max-h-72 overflow-y-auto">
                  {p.websites.map((w) => (
                    <Link
                      key={w.id}
                      href={switchHref(w.id)}
                      onClick={(e) => {
                        closeDropdown(e);
                        closeDrawer();
                      }}
                      aria-current={w.id === site.id ? "page" : undefined}
                      className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-2"
                    >
                      <SiteIcon slug={p.workspace.slug} websiteId={w.id} name={w.name} className="size-6 rounded-md bg-surface-2 text-[11px] font-semibold text-muted" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{w.name}</span>
                        <span className="block truncate text-xs text-subtle">{w.client ?? w.domain}</span>
                      </span>
                      {w.id === site.id && <Check className="size-4 shrink-0 text-brand" aria-hidden />}
                    </Link>
                  ))}
                </div>
                <Link
                  href={`${wsBase}/websites`}
                  onClick={(e) => {
                    closeDropdown(e);
                    closeDrawer();
                  }}
                  className="mt-1 block border-t border-border px-2 pt-2 pb-1 text-sm text-brand hover:underline"
                >
                  All websites
                </Link>
              </div>
            </details>

            <nav className={`flex flex-col gap-0.5 ${c ? "items-center" : ""}`} aria-label="Website sections">
              <TopLink href={siteBase} label="Overview" icon={LayoutDashboard} active={homeActive} collapsed={c} onNavigate={closeDrawer} />
              {groups.map((g) => (
                <MenuGroup
                  key={g.key}
                  id={`nav-${g.key}${inDrawer ? "-m" : ""}`}
                  label={g.label}
                  icon={g.icon}
                  leaves={g.items.map(resolve)}
                  open={!closed.has(g.key)}
                  collapsed={c}
                  onToggle={() => toggleGroup(g.key)}
                  onNavigate={closeDrawer}
                />
              ))}
            </nav>
          </div>
        )}

        {/* Workspace settings */}
        {p.settings.length > 0 && (
          <nav className={`border-t border-border pt-4 ${c ? "flex flex-col items-center" : "w-full"}`} aria-label="Workspace settings">
            <MenuGroup
              id={`nav-${WORKSPACE_GROUP}${inDrawer ? "-m" : ""}`}
              label="Workspace settings"
              icon={Settings2}
              leaves={p.settings.map((i) => ({
                href: i.href,
                label: i.label,
                active: matches(path, i.href, i.exact),
                badge: 0,
                locked: i.locked
              }))}
              open={!closed.has(WORKSPACE_GROUP)}
              collapsed={c}
              onToggle={() => toggleGroup(WORKSPACE_GROUP)}
              onNavigate={closeDrawer}
            />
          </nav>
        )}
      </div>

      {/* Account (pinned) */}
      <div className={`shrink-0 border-t border-border py-3 ${c ? "flex justify-center px-2" : "px-3"}`}>
        {c ? (
          <Flyout
            trigger={
              <Link
                href="/account"
                aria-label="Account settings"
                className="grid size-10 place-items-center rounded-full bg-brand text-xs font-semibold text-brand-contrast"
              >
                {p.user.name.slice(0, 1).toUpperCase()}
              </Link>
            }
          >
            <div className="flex items-center gap-2 px-2.5 py-1">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{p.user.name}</span>
                <span className="block truncate text-xs text-subtle">{p.user.email}</span>
              </span>
              {p.signOut}
            </div>
          </Flyout>
        ) : (
          <div className="flex items-center gap-2.5 rounded-lg border border-border bg-surface-2 p-2">
            <Link href="/account" onClick={closeDrawer} className="flex min-w-0 flex-1 items-center gap-2.5" title="Account settings">
              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-brand text-xs font-semibold text-brand-contrast">
                {p.user.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{p.user.name}</span>
                <span className="block truncate text-xs text-subtle">{p.user.email}</span>
              </span>
            </Link>
            {p.signOut}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div style={p.theme} className="flex min-h-full flex-1">
      {/* Desktop sidebar */}
      <aside
        ref={asideRef}
        className={`sticky top-0 z-30 hidden h-screen shrink-0 border-r border-border bg-sidebar lg:block print:hidden ${collapsed ? "w-16" : "w-64"}`}
      >
        {renderSidebar(collapsed, false)}
      </aside>

      {/* Mobile drawer */}
      {drawer && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <button type="button" className="absolute inset-0 bg-black/30" aria-label="Close navigation" onClick={closeDrawer} />
          <aside ref={drawerRef} className="absolute inset-y-0 left-0 w-72 border-r border-border bg-sidebar shadow-pop">
            <button
              type="button"
              onClick={closeDrawer}
              className="absolute top-4 right-3 z-10 rounded-lg p-1.5 text-muted hover:bg-surface-2"
              aria-label="Close navigation"
            >
              <X className="size-5" />
            </button>
            {renderSidebar(false, true)}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-3 border-b border-border bg-surface/85 px-4 backdrop-blur sm:px-6 lg:px-8 print:hidden">
          <button type="button" onClick={() => setDrawer(true)} className="-ml-1.5 rounded-lg p-1.5 text-muted hover:bg-surface-2 lg:hidden" aria-label="Open navigation">
            <Menu className="size-5" />
          </button>
          <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
            <ol className="flex min-w-0 items-center gap-1.5 text-sm">
              {crumbs.length === 0 && <li className="truncate font-medium">{p.workspace.name}</li>}
              {crumbs.map((c, i) => {
                const last = i === crumbs.length - 1;
                return (
                  <li key={`${i}-${c.label}`} className={`min-w-0 items-center gap-1.5 ${last ? "flex" : "hidden sm:flex"}`}>
                    {i > 0 && <ChevronRight className={`size-3.5 shrink-0 text-subtle ${last ? "hidden sm:block" : ""}`} aria-hidden />}
                    {c.href && !last ? (
                      <Link href={c.href} className="truncate text-muted hover:text-foreground">
                        {c.label}
                      </Link>
                    ) : (
                      <span className={`truncate ${last ? "font-medium text-foreground" : "text-muted"}`} aria-current={last ? "page" : undefined}>
                        {c.label}
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          </nav>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8 print:max-w-none print:p-0">{p.children}</main>
      </div>
    </div>
  );
}
