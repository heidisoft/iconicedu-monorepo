'use client';

import { useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';

import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { PageIcon } from '@iconicedu/web/components/admin/page-icon';
import { AdminSideMenu } from '@iconicedu/web/components/admin/admin-side-menu';
import { TEACHING_GROUPS, teachingSection } from './teaching-sections';
import { TeachingActionsSlot } from './teaching-ui';

/**
 * The frame every Teaching page shares, loading or loaded: the header, the grouped
 * side menu the admin pages use, and the open page's heading, read from the address.
 */
export function TeachingFrame({
  basePath,
  children,
}: {
  /** `/<org>/teaching`; each page's id follows it. */
  basePath: string;
  children: ReactNode;
}) {
  const pathname = usePathname() ?? '';
  const section = teachingSection(pathname.slice(basePath.length + 1).split('/')[0]);
  const [actions, setActions] = useState<HTMLElement | null>(null);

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
              href: `${basePath}/${id}`,
            })),
          }))}
        />
      }
    >
      <AdminPageHeading
        title={section.title}
        description={section.description}
        actions={
          section.hasAction ? <div ref={setActions} className="contents" /> : undefined
        }
        icon={<PageIcon icon={section.icon} accent={section.accent} />}
      />
      <TeachingActionsSlot value={actions}>{children}</TeachingActionsSlot>
    </AdminPageShell>
  );
}
