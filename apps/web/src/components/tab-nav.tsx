"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** Section tabs that highlight from the URL (exact for the first tab, prefix for the rest). */
export function TabNav({ items, label }: { items: { href: string; label: string; exact?: boolean; badge?: number; badgeLabel?: string }[]; label: string }) {
  const path = usePathname();
  return (
    <nav className="-mb-px flex gap-1 overflow-x-auto" aria-label={label}>
      {items.map((t) => {
        const active = t.exact ? path === t.href : path === t.href || path.startsWith(`${t.href}/`);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className="whitespace-nowrap border-b-2 border-transparent px-3 py-2.5 text-sm text-muted transition hover:text-foreground aria-[current=page]:border-brand aria-[current=page]:font-medium aria-[current=page]:text-foreground"
          >
            {t.label}
            {!!t.badge && (
              <span className="ml-1.5 inline-grid min-w-5 place-items-center rounded-full bg-danger px-1.5 text-[11px] leading-5 font-semibold text-white">
                {t.badge > 99 ? "99+" : t.badge}
                <span className="sr-only"> {t.badgeLabel ?? "new"}</span>
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
