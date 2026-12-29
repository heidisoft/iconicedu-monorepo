'use client';

import type { ReactNode } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';

import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminSideMenu } from '@iconicedu/web/components/admin/admin-side-menu';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { TEACHING_GROUPS, teachingSection } from './teaching-sections';

/**
 * The frame every Teaching page shares, loading or loaded: the header, the grouped
 * side menu the admin pages use, and the open page's heading, read from `?tab=`.
 */
export function TeachingFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? '';
  const section = teachingSection(useSearchParams()?.get('tab'));
  const Icon = section.icon;

  return (
    <AdminPageShell
      title="Teaching"
      menu={
        <AdminSideMenu
          label="Teaching"
          activeId={section.id}
          groups={TEACHING_GROUPS.map(({ label, sections }) => ({
            label,
            items: sections.map(({ id, label: itemLabel, icon }) => ({
              id,
              label: itemLabel,
              icon,
              href: `${pathname}?tab=${id}`,
            })),
          }))}
        />
      }
    >
      <AdminPageHeading
        title={section.title}
        description={section.description}
        icon={
          <span
            className={cn(
              'flex size-12 items-center justify-center rounded-2xl',
              section.accent,
            )}
          >
            <Icon className="size-6" />
          </span>
        }
      />
      {children}
    </AdminPageShell>
  );
}
