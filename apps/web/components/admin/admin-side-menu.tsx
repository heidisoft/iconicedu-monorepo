'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ComponentType } from 'react';
import { cn } from '@iconicedu/ui-web/lib/utils';

export type AdminSideMenuItem = {
  id: string;
  label: string;
  href: string;
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
};

export type AdminSideMenuGroup = {
  label: string;
  items: readonly AdminSideMenuItem[];
};

/**
 * The item for the current page: the one whose path is the longest prefix of the
 * URL, so `/admin/users/families` picks "Manage families" over "All users".
 */
export function findActiveItemId(
  groups: readonly AdminSideMenuGroup[],
  pathname: string,
): string | undefined {
  let best: { id: string; length: number } | undefined;
  for (const { items } of groups) {
    for (const { id, href } of items) {
      const path = href.split('?')[0];
      const matches = pathname === path || pathname.startsWith(`${path}/`);
      if (matches && (!best || path.length > best.length)) {
        best = { id, length: path.length };
      }
    }
  }
  return best?.id;
}

/**
 * A grouped left-hand menu for an admin area. Pages whose sections share one path
 * (`?section=`) pass `activeId`; otherwise the current URL decides. Below the `lg`
 * breakpoint the links wrap in rows and the group headings are hidden.
 */
export function AdminSideMenu({
  label,
  groups,
  activeId,
}: {
  label: string;
  groups: readonly AdminSideMenuGroup[];
  activeId?: string;
}) {
  const pathname = usePathname() ?? '';
  const current = activeId ?? findActiveItemId(groups, pathname);

  return (
    <nav
      aria-label={label}
      className="flex min-w-0 flex-wrap gap-1 max-lg:border-b max-lg:border-border/60 max-lg:pb-3 lg:sticky lg:top-6 lg:flex-col lg:gap-6"
    >
      {groups.map((group, groupIndex) => {
        const headingId = `admin-side-menu-group-${groupIndex}`;
        return (
          <div key={group.label} className="contents lg:block">
            <p
              id={headingId}
              className="hidden px-3 pb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/80 lg:block"
            >
              {group.label}
            </p>
            <ul
              aria-labelledby={headingId}
              className="flex flex-wrap gap-1 lg:flex-col lg:flex-nowrap lg:gap-0.5"
            >
              {group.items.map(({ id, label: itemLabel, href, icon: Icon }) => {
                const active = current === id;
                return (
                  <li key={id}>
                    <Link
                      href={href}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'flex h-10 items-center gap-2.5 rounded-md px-3 text-sm text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:w-full',
                        active &&
                          'bg-primary/10 font-semibold text-primary hover:bg-primary/10 hover:text-primary dark:bg-primary/15',
                      )}
                    >
                      <Icon aria-hidden className="size-4 shrink-0" />
                      {itemLabel}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}
