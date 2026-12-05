import { memo } from 'react';
import {
  AvatarWithStatus,
  getAvatarRoleLabel,
} from '@iconicedu/ui-web/components/shared/avatar-with-status';
import { Badge } from '@iconicedu/ui-web/ui/badge';
import { MessageCircleMore } from 'lucide-react';
import type { ThreadVM } from '@iconicedu/shared-types';
import { getProfileDisplayName } from '@iconicedu/ui-web/lib/display-name';
import { cn } from '@iconicedu/ui-web/lib/utils';

interface ThreadIndicatorProps {
  thread: ThreadVM;
  onClick: () => void;
  unreadCount?: number;
  /** The thread is open inline: the pill shows as active. */
  expanded?: boolean;
}

export const ThreadIndicator = memo(function ThreadIndicator({
  thread,
  onClick,
  unreadCount = 0,
  expanded = false,
}: ThreadIndicatorProps) {
  const participantPreview = thread.participants.slice(0, 2);
  return (
    // A plain button: <Button> strips local colour classes, and this pill needs
    // its own outline plus an active state while the thread is open.
    <button
      type="button"
      onClick={onClick}
      aria-expanded={expanded}
      aria-label={`${expanded ? 'Hide' : 'Show'} ${thread.stats.messageCount} ${
        thread.stats.messageCount === 1 ? 'reply' : 'replies'
      }`}
      data-expanded={expanded ? 'true' : undefined}
      className={cn(
        'inline-flex h-7 min-h-7 w-fit shrink-0 cursor-pointer select-none items-center gap-1.5 self-center rounded-full border px-2 text-primary outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50',
        expanded
          ? 'border-primary bg-primary/10 hover:bg-primary/15'
          : 'border-border bg-background hover:bg-muted',
      )}
    >
      <MessageCircleMore className="h-4 w-4" />
      <span className="text-[12px] font-semibold tracking-tight leading-none">
        {thread.stats.messageCount}{' '}
      </span>
      <span className="text-[12px] font-semibold leading-none">
        {thread.stats.messageCount === 1 ? 'reply' : 'replies'}
      </span>
      {unreadCount > 0 && (
        <Badge
          variant="secondary"
          className="h-5 px-1.5 text-[10px] font-semibold uppercase"
        >
          New
        </Badge>
      )}
      {unreadCount > 0 && (
        <Badge variant="destructive" className="h-5 min-w-[1.25rem] px-1.5 text-xs">
          {unreadCount}
        </Badge>
      )}
      <div className="flex -space-x-2">
        {participantPreview.map((participant) => {
          const participantName = getProfileDisplayName(participant.profile);
          return (
            <AvatarWithStatus
              accountId={participant.ids.accountId}
              profileId={participant.ids.id}
              key={participant.ids.id}
              name={participantName}
              avatar={participant.profile.avatar}
              themeKey={participant.ui?.themeKey}
              roleLabel={getAvatarRoleLabel(participant.kind)}
              sizeClassName="h-5 w-5 border-2 border-background"
              fallbackClassName="text-[11px]"
              enableProfilePreview={false}
            />
          );
        })}
      </div>
    </button>
  );
});
