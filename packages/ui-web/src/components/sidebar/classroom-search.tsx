'use client';

import * as React from 'react';
import type { LearningSpaceVM } from '@iconicedu/shared-types';
import { Languages } from 'lucide-react';

import { ThemedIconBadge } from '@iconicedu/ui-web/components/shared/themed-icon';
import { getProfileDisplayName } from '@iconicedu/ui-web/lib/display-name';
import { getLearningSpaceIcon } from '@iconicedu/ui-web/lib/icons';
import { SidebarSearchDialog } from './sidebar-search-dialog';

/** Staff search across every classroom, by title, subject, student or tutor. */
export function ClassroomSearch({
  open,
  onOpenChange,
  learningSpaces,
  recentLearningSpaces,
  dashboardBasePath,
  onNavigate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  learningSpaces: LearningSpaceVM[];
  /** Shown first, latest first. */
  recentLearningSpaces: LearningSpaceVM[];
  dashboardBasePath: string;
  onNavigate: (href: string) => void;
}) {
  const toItems = (spaces: LearningSpaceVM[]) =>
    spaces.map((space) => {
      const channel = space.channels.primaryChannel;
      // The same person can be listed on both the classroom and its channel.
      const people = Array.from(
        new Map(
          [
            ...(space.participants ?? []),
            ...(channel.collections.participants ?? []),
          ].map((person) => [person.ids.id, person]),
        ).values(),
      );
      const names = (kind: string) =>
        people
          .filter((person) => person.kind === kind)
          .map((person) => getProfileDisplayName(person.profile, '').trim())
          .filter(Boolean);
      const students = names('child');
      const tutors = names('educator');
      return {
        id: channel.ids.id,
        label: space.basics.title,
        description: [
          students.join(', '),
          tutors.length > 0 ? `with ${tutors.join(', ')}` : '',
        ]
          .filter(Boolean)
          .join(' '),
        keywords: [space.basics.subject ?? ''],
        icon: (
          <ThemedIconBadge
            icon={getLearningSpaceIcon(
              space.basics.iconKey ?? channel.basics.iconKey ?? null,
              Languages,
            )}
            themeKey={channel.ui?.themeKey ?? null}
            size="sm"
            className="shrink-0 rounded-full"
          />
        ),
        onSelect: () => {
          onOpenChange(false);
          onNavigate(`${dashboardBasePath}/s/${channel.ids.id}`);
        },
      };
    });
  // Each classroom appears once, so searching never lists the same one twice.
  const recentIds = new Set(recentLearningSpaces.map((space) => space.ids.id));
  const others = toItems(
    learningSpaces.filter((space) => !recentIds.has(space.ids.id)),
  ).sort((a, b) => a.label.localeCompare(b.label));

  return (
    <SidebarSearchDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Find a classroom"
      description="Search every classroom by name, subject, student or tutor."
      placeholder="Search classrooms, students or tutors…"
      emptyMessage="No classrooms found."
      groups={[
        { label: 'Recently opened', items: toItems(recentLearningSpaces) },
        { label: recentIds.size > 0 ? 'Other classrooms' : 'Classrooms', items: others },
      ]}
    />
  );
}
