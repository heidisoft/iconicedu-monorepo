'use client';

import * as React from 'react';
import type { ChannelVM, DirectMessageContact } from '@iconicedu/shared-types';

import { AvatarWithStatus } from '@iconicedu/ui-web/components/shared/avatar-with-status';
import { getProfileDisplayName } from '@iconicedu/ui-web/lib/display-name';
import { Button } from '@iconicedu/ui-web/ui/button';
import { useSidebar } from '@iconicedu/ui-web/ui/sidebar';
import { GroupMessageIcon } from './nav-direct-messages';
import { SidebarSearchDialog } from './sidebar-search-dialog';
import type { WorkspaceNavigation } from './workspace-menu';

const CONTACT_KIND_LABELS: Record<DirectMessageContact['kind'], string> = {
  guardian: 'Parent',
  educator: 'Tutor',
  staff: 'Staff',
  child: 'Student',
};

type ContactsState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; contacts: DirectMessageContact[] };

/** Finds an existing conversation, or starts one with anyone the person may message. */
export function DirectMessageSearch({
  open,
  onOpenChange,
  dms,
  currentUserId,
  dashboardBasePath,
  actions,
  onNavigate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  dms: ChannelVM[];
  currentUserId: string;
  dashboardBasePath: string;
  actions: NonNullable<WorkspaceNavigation['directMessages']>;
  onNavigate: (href: string) => void;
}) {
  const { setOpenMobile } = useSidebar();
  const [state, setState] = React.useState<ContactsState>({ status: 'loading' });
  const [isStarting, setIsStarting] = React.useState(false);
  const [startError, setStartError] = React.useState<string | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  const loadContacts = actions.loadContacts;

  // Reload on each opening: who may be messaged follows active classes.
  React.useEffect(() => {
    if (!open) return;
    let isCurrent = true;
    setState({ status: 'loading' });
    setStartError(null);
    loadContacts().then(
      (contacts) => isCurrent && setState({ status: 'ready', contacts }),
      () => isCurrent && setState({ status: 'error' }),
    );
    return () => {
      isCurrent = false;
    };
  }, [attempt, loadContacts, open]);

  const conversations = dms.map((dm) => {
    const others = dm.collections.participants.filter(
      (participant) => participant.ids.accountId !== currentUserId,
    );
    const name =
      others.map((other) => getProfileDisplayName(other.profile, 'User')).join(', ') ||
      dm.basics.topic ||
      'Direct message';
    return {
      dm,
      name,
      isGroup: dm.basics.kind === 'group_dm',
      avatar: others[0]?.profile.avatar,
    };
  });
  // Someone in a group conversation can still be messaged on their own.
  const alreadyMessaged = new Set(
    dms
      .filter((dm) => dm.basics.kind !== 'group_dm')
      .flatMap((dm) => dm.collections.participants.map(({ ids }) => ids.id)),
  );
  const newContacts =
    state.status === 'ready'
      ? state.contacts.filter((contact) => !alreadyMessaged.has(contact.id))
      : [];

  const start = async (contact: DirectMessageContact) => {
    setIsStarting(true);
    setStartError(null);
    try {
      await actions.start(contact);
      onOpenChange(false);
      setOpenMobile(false);
    } catch (error) {
      setStartError(
        error instanceof Error ? error.message : 'Unable to open the conversation.',
      );
    } finally {
      setIsStarting(false);
    }
  };

  return (
    <SidebarSearchDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Direct messages"
      description="Find a conversation or start a new one."
      placeholder="Search people…"
      disabled={isStarting}
      emptyMessage={
        state.status !== 'ready'
          ? 'No conversations found.'
          : conversations.length || newContacts.length
            ? 'No one found.'
            : 'There is no one to message yet.'
      }
      groups={[
        {
          label: 'Conversations',
          items: conversations.map(({ dm, name, avatar, isGroup }) => ({
            id: dm.ids.id,
            label: name,
            icon: isGroup ? (
              <GroupMessageIcon />
            ) : (
              <AvatarWithStatus
                name={name}
                avatar={avatar}
                showStatus={false}
                sizeClassName="size-7"
                fallbackClassName="text-xs font-medium"
              />
            ),
            onSelect: () => {
              onOpenChange(false);
              onNavigate(`${dashboardBasePath}/dm/${dm.ids.id}`);
            },
          })),
        },
        {
          label: 'Start a conversation',
          items: newContacts.map((contact) => ({
            id: `contact:${contact.id}`,
            label: contact.name,
            description: CONTACT_KIND_LABELS[contact.kind],
            icon: (
              <AvatarWithStatus
                name={contact.name}
                avatar={{ source: 'seed', url: null, seed: contact.id }}
                showStatus={false}
                sizeClassName="size-7"
                fallbackClassName="text-xs font-medium"
              />
            ),
            onSelect: () => void start(contact),
          })),
        },
      ]}
    >
      {state.status === 'loading' ? (
        <p role="status" className="text-muted-foreground px-4 pt-3 text-xs">
          Loading people…
        </p>
      ) : null}
      {state.status === 'error' ? (
        <div role="alert" className="flex items-center gap-2 px-4 pt-3 text-xs">
          <span className="text-destructive">Unable to load people.</span>
          <Button
            variant="link"
            size="sm"
            className="h-auto p-0 text-xs"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Try again
          </Button>
        </div>
      ) : null}
      {startError ? (
        <p role="alert" className="text-destructive px-4 pt-3 text-xs">
          {startError}
        </p>
      ) : null}
    </SidebarSearchDialog>
  );
}
