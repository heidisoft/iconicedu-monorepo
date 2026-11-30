import * as React from 'react';
import { BriefcaseBusiness, Users, UsersRound } from 'lucide-react';
import type { MessageAudienceTone } from '@iconicedu/utils';
import { cn } from '@iconicedu/ui-web/lib/utils';

/**
 * Theme token classes for each audience tone. Matches the mobile composer so
 * the same audience reads the same colour on both apps.
 */
export const AUDIENCE_TONE_CLASSES: Record<MessageAudienceTone, string> = {
  everyone: 'bg-primary-subtle text-primary',
  staff: 'bg-accent-periwinkle text-accent-periwinkle-foreground',
  parent: 'bg-accent-peach text-accent-peach-foreground',
  tutor: 'bg-accent-lime text-accent-lime-foreground',
  student: 'bg-accent-pink text-accent-pink-foreground',
};

export type AudienceAvatarContent =
  | { kind: 'everyone' }
  | { kind: 'staff' }
  | { kind: 'group' }
  | { kind: 'initials'; initials: string };

/** Round, colour-coded audience marker: an icon for Everyone/Staff/groups, initials for a person. */
export function AudienceAvatar({
  tone,
  content,
  className,
}: {
  tone: MessageAudienceTone;
  content: AudienceAvatarContent;
  className?: string;
}) {
  const icon = 'size-[55%]';
  return (
    <span
      aria-hidden="true"
      data-audience-tone={tone}
      className={cn(
        'inline-flex size-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold',
        AUDIENCE_TONE_CLASSES[tone],
        className,
      )}
    >
      {content.kind === 'everyone' ? (
        <Users className={icon} />
      ) : content.kind === 'staff' ? (
        <BriefcaseBusiness className={icon} />
      ) : content.kind === 'group' ? (
        <UsersRound className={icon} />
      ) : (
        content.initials
      )}
    </span>
  );
}
