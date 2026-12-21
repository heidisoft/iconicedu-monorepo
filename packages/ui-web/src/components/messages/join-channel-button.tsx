'use client';

import { useState, type ReactNode } from 'react';
import { COMMUNITY_RULES } from '@iconicedu/shared-types';
import { Loader2 } from 'lucide-react';

import { Button } from '@iconicedu/ui-web/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@iconicedu/ui-web/ui/dialog';

/** Joins; a refusal comes back in words, with `agree_first` when rules come first. */
export type JoinChannelHandler = (options?: {
  agreedToRules?: boolean;
}) => Promise<{ reason: string | null; message: string } | null | void>;

const FAILED = 'Could not join. Try again.';

/** Joins a channel, showing a community's rules first (ADR-028 §10). */
export function JoinChannelButton({
  onJoin,
  onError,
  needsAgreement = false,
  children = 'Join channel',
  ...button
}: {
  onJoin: JoinChannelHandler;
  /** Why it did not work, or null when trying again. */
  onError: (message: string | null) => void;
  /** Known to need agreement; otherwise the refusal says so. */
  needsAgreement?: boolean;
  children?: ReactNode;
  'aria-label'?: string;
}) {
  const [isJoining, setIsJoining] = useState(false);
  const [isAsking, setIsAsking] = useState(false);

  const join = async (agreedToRules: boolean) => {
    setIsJoining(true);
    onError(null);
    try {
      const refusal = await onJoin(agreedToRules ? { agreedToRules } : undefined);
      if (refusal?.reason === 'agree_first' && !agreedToRules) {
        setIsAsking(true);
        return;
      }
      setIsAsking(false);
      if (refusal) onError(refusal.message);
    } catch {
      setIsAsking(false);
      onError(FAILED);
    } finally {
      setIsJoining(false);
    }
  };

  return (
    <>
      <Button
        size="sm"
        disabled={isJoining}
        onClick={() => (needsAgreement ? setIsAsking(true) : void join(false))}
        {...button}
      >
        {isJoining ? <Loader2 aria-hidden className="mr-2 size-4 animate-spin" /> : null}
        {children}
      </Button>
      <Dialog open={isAsking} onOpenChange={setIsAsking}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Community rules</DialogTitle>
            <DialogDescription>Agree to these before you take part.</DialogDescription>
          </DialogHeader>
          <ul className="flex list-disc flex-col gap-2 pl-5 text-sm">
            {COMMUNITY_RULES.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setIsAsking(false)}>
              Not now
            </Button>
            <Button type="button" disabled={isJoining} onClick={() => void join(true)}>
              I agree
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
