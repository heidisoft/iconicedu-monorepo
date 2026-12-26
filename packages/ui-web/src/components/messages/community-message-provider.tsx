'use client';

import * as React from 'react';
import type { MessageVM } from '@iconicedu/shared-types';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@iconicedu/ui-web/ui/alert-dialog';
import { getProfileDisplayName } from '@iconicedu/ui-web/lib/display-name';

/** Blocks the person; `error` says in plain words why it wasn't possible. */
export type BlockMemberHandler = (input: {
  orgId: string;
  profileId: string;
}) => Promise<{ error: string | null }>;

type CommunityMessageActions = {
  block: ((message: MessageVM) => void) | null;
  /** Where a moderator prepares a public page from this question; null for others. */
  publishHref: ((message: MessageVM) => string) | null;
};

const NONE: CommunityMessageActions = { block: null, publishHref: null };
const CommunityMessageContext = React.createContext<CommunityMessageActions>(NONE);

/** What the community adds to a message's menu; nothing where it is off. */
export function useCommunityMessageActions() {
  return React.useContext(CommunityMessageContext);
}

/** Staff and students can't be blocked, so it isn't offered (ADR-028 §10). */
export function canBlockSender(message: MessageVM): boolean {
  const { kind } = message.core.sender;
  return kind === 'guardian' || kind === 'educator';
}

export function CommunityMessageProvider({
  blockMember,
  publishHref = null,
  children,
}: {
  /** Leave out where the community is off, or for students. */
  blockMember?: BlockMemberHandler;
  /** For people who moderate the community. */
  publishHref?: ((message: MessageVM) => string) | null;
  children: React.ReactNode;
}) {
  const [message, setMessage] = React.useState<MessageVM | null>(null);
  const [isBusy, setIsBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const actions = React.useMemo(
    () => ({ block: blockMember ? setMessage : null, publishHref }),
    [blockMember, publishHref],
  );
  const close = () => {
    setMessage(null);
    setError(null);
  };
  const name = message
    ? getProfileDisplayName(message.core.sender.profile, 'this person')
    : '';

  const block = async () => {
    if (!message || !blockMember) return;
    setIsBusy(true);
    setError(null);
    const result = await blockMember({
      orgId: message.ids.orgId,
      profileId: message.core.sender.ids.id,
    }).catch(() => ({ error: 'Could not block them. Try again.' }));
    setIsBusy(false);
    if (result.error) setError(result.error);
    else close();
  };

  return (
    <CommunityMessageContext.Provider value={actions}>
      {children}
      <AlertDialog open={message !== null} onOpenChange={(open) => !open && close()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Block {name}?</AlertDialogTitle>
            <AlertDialogDescription>
              You won’t see what they post in the community, and neither of you can
              message the other directly. Class channels stay as they are. They aren’t
              told. You can undo this in Your community.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={isBusy}
              onClick={(event) => {
                // Stays open until it worked, so a refusal can be read.
                event.preventDefault();
                void block();
              }}
            >
              Block
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </CommunityMessageContext.Provider>
  );
}
