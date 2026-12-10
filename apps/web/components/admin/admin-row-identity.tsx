import { Avatar, AvatarFallback, AvatarImage } from '@iconicedu/ui-web/ui/avatar';
import { cn } from '@iconicedu/ui-web/lib/utils';

/** A participant as the admin lists carry it. */
export type AdminRowParticipant = {
  id: string;
  displayName: string;
  kind?: string | null;
  avatarUrl?: string | null;
  themeKey?: string | null;
};

/**
 * Names for a row's second line: "Maya C", "Maya C & Leo M", or
 * "Maya C, Leo M, Ana P +2" once there are more than `max`.
 */
export function summarizeNames(names: readonly string[], max = 3): string {
  const clean = names.map((name) => name.trim()).filter(Boolean);
  if (clean.length <= 2) return clean.join(' & ');
  if (clean.length <= max) return clean.join(', ');
  return `${clean.slice(0, max).join(', ')} +${clean.length - max}`;
}

/** Overlapping avatars for a row's members, with a "+N" for the rest. */
export function ParticipantStack({
  participants,
  max = 4,
  className,
}: {
  participants: readonly AdminRowParticipant[];
  max?: number;
  className?: string;
}) {
  if (participants.length === 0) {
    return <span className="text-muted-foreground">—</span>;
  }
  const shown = participants.slice(0, max);
  const rest = participants.length - shown.length;
  return (
    <div
      className={cn('flex items-center', className)}
      title={participants.map((p) => p.displayName).join(', ')}
    >
      <span className="sr-only">
        {participants.length} {participants.length === 1 ? 'member' : 'members'}:{' '}
        {participants.map((p) => p.displayName).join(', ')}
      </span>
      <div aria-hidden className="flex -space-x-2">
        {shown.map((participant) => {
          const themeClass = participant.themeKey ? `theme-${participant.themeKey}` : '';
          return (
            <Avatar
              key={participant.id}
              className={cn('size-7 shrink-0 ring-2 ring-card', themeClass)}
            >
              {participant.avatarUrl ? (
                <AvatarImage src={participant.avatarUrl} alt="" />
              ) : null}
              <AvatarFallback
                className={cn('text-[0.7rem]', themeClass && 'theme-bg theme-fg')}
              >
                {(participant.displayName?.[0] ?? '?').toUpperCase()}
              </AvatarFallback>
            </Avatar>
          );
        })}
        {rest > 0 && (
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-[0.7rem] font-medium text-muted-foreground ring-2 ring-card">
            +{rest}
          </span>
        )}
      </div>
    </div>
  );
}
