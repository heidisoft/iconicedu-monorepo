'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Hash } from 'lucide-react';
import type { ChannelDirectoryEntryVM } from '@iconicedu/shared-types';
import {
  JoinChannelButton,
  type JoinChannelHandler,
} from '@iconicedu/ui-web/components/messages/join-channel-button';
import { Button } from '@iconicedu/ui-web/ui/button';
import { audienceWords } from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channel-summary';

type ChannelInput = { orgId: string; channelId: string };

const members = (count: number) => (count === 1 ? '1 member' : `${count} members`);

/** Open channels, each with Join, or Open and Leave once joined. */
export function ChannelDirectory({
  orgSlug,
  orgId,
  entries,
  joinChannel,
  leaveChannel,
}: {
  orgSlug: string;
  orgId: string;
  entries: ChannelDirectoryEntryVM[];
  joinChannel: (
    input: ChannelInput & { agreedToRules?: boolean },
  ) => ReturnType<JoinChannelHandler>;
  leaveChannel: (input: ChannelInput) => Promise<void>;
}) {
  const router = useRouter();
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const href = (channelId: string) => `/${orgSlug}/c/${channelId}`;

  const join =
    (channelId: string): JoinChannelHandler =>
    async (options) => {
      const refusal = await joinChannel({ orgId, channelId, ...options });
      if (refusal) return refusal;
      router.push(href(channelId));
      router.refresh();
    };

  const leave = async (channelId: string) => {
    setBusyId(channelId);
    setError(null);
    try {
      await leaveChannel({ orgId, channelId });
      router.refresh();
    } catch {
      setError('Could not leave. Try again.');
    } finally {
      setBusyId(null);
    }
  };

  if (!entries.length) {
    return (
      <p className="mt-8 rounded-lg border p-6 text-center text-sm text-muted-foreground">
        There are no channels to join yet.
      </p>
    );
  }
  return (
    <>
      {error ? (
        <p role="alert" className="mt-4 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <ul className="mt-6 divide-y rounded-lg border" aria-label="Channels you can join">
        {entries.map((entry) => (
          <li key={entry.channelId} className="flex items-start gap-3 p-4">
            <Hash aria-hidden className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p className="font-medium">{entry.topic}</p>
              {entry.description ? (
                <p className="text-sm text-muted-foreground">{entry.description}</p>
              ) : null}
              <p className="mt-1 text-xs text-muted-foreground">
                {members(entry.memberCount)} · For{' '}
                {audienceWords(entry.audienceKinds).toLowerCase()}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              {entry.isMember ? (
                <>
                  <Button size="sm" variant="outline" asChild>
                    <a href={href(entry.channelId)}>Open</a>
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busyId === entry.channelId}
                    onClick={() => void leave(entry.channelId)}
                    aria-label={`Leave ${entry.topic}`}
                  >
                    Leave
                  </Button>
                </>
              ) : (
                <JoinChannelButton
                  onJoin={join(entry.channelId)}
                  onError={setError}
                  aria-label={`Join ${entry.topic}`}
                >
                  Join
                </JoinChannelButton>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
