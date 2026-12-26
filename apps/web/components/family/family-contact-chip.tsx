'use client';

import * as React from 'react';
import type { FamilyContactVM } from '@iconicedu/shared-types';
import { Avatar, AvatarFallback, AvatarImage } from '@iconicedu/ui-web/ui/avatar';
import { Popover, PopoverContent, PopoverTrigger } from '@iconicedu/ui-web/ui/popover';

import { AskQuestionDialog } from '@iconicedu/web/components/family/ask-question-dialog';
import { FamilyContactsCard } from '@iconicedu/web/components/family/family-contacts-card';

/**
 * A parent's contact, always in the sidebar (ADR-029): who looks after their
 * family, and a way to ask them something from any page.
 */
export function FamilyContactChip({
  contacts,
  orgId,
  orgSlug,
  profileId,
}: {
  contacts: FamilyContactVM[];
  orgId: string;
  orgSlug: string;
  profileId: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [asking, setAsking] = React.useState<FamilyContactVM | null>(null);
  const first = contacts[0];
  if (!first) return null;
  const others = contacts.length - 1;
  const label =
    others > 0 ? `${first.displayName} and ${others} more` : first.displayName;

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`Your contact: ${label}`}
            className="flex w-full items-center gap-2 rounded-md p-2 text-left text-sm outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring group-data-[collapsible=icon]:size-8 group-data-[collapsible=icon]:p-0"
          >
            <Avatar className="size-8 shrink-0">
              {first.avatarUrl ? <AvatarImage src={first.avatarUrl} alt="" /> : null}
              <AvatarFallback>
                {first.displayName.slice(0, 1).toUpperCase()}
              </AvatarFallback>
            </Avatar>
            <span className="grid min-w-0 flex-1 leading-tight group-data-[collapsible=icon]:hidden">
              <span className="truncate text-xs text-muted-foreground">
                {contacts.length === 1 ? 'Your contact' : 'Your contacts'}
              </span>
              <span className="truncate font-medium">{label}</span>
            </span>
          </button>
        </PopoverTrigger>
        <PopoverContent side="right" align="end" className="w-80">
          <FamilyContactsCard
            contacts={contacts}
            orgId={orgId}
            orgSlug={orgSlug}
            profileId={profileId}
            onAsk={(contact) => {
              setOpen(false);
              setAsking(contact);
            }}
          />
        </PopoverContent>
      </Popover>
      <AskQuestionDialog
        open={asking !== null}
        onOpenChange={(next) => {
          if (!next) setAsking(null);
        }}
        orgId={orgId}
        orgSlug={orgSlug}
        contact={asking}
      />
    </>
  );
}
