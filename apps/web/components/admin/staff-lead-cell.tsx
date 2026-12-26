import type { StaffAssignmentSummaryVM } from '@iconicedu/shared-types';
import { Badge } from '@iconicedu/ui-web';
import { formatCalendarDay } from '@iconicedu/utils';

/** The lead of a family or classroom in an admin list, and whether the reader is on it. */
export function StaffLeadCell({
  staff,
}: {
  /** Null when nobody leads it; undefined when that isn't known. */
  staff: StaffAssignmentSummaryVM | null | undefined;
}) {
  if (staff === undefined) return <span className="text-muted-foreground">—</span>;
  const lead = staff?.lead;
  return (
    <div className="flex flex-col items-start gap-1 text-sm">
      {lead ? (
        <span className="max-w-40 truncate">{lead.displayName}</span>
      ) : (
        <span className="text-muted-foreground">No lead</span>
      )}
      {lead && !lead.active ? (
        <Badge
          variant="outline"
          className="border-warning/30 bg-warning/10 font-normal text-warning"
        >
          Can’t act now
        </Badge>
      ) : null}
      {lead?.active && lead.awayUntil ? (
        <Badge variant="outline" className="font-normal">
          Away until {formatCalendarDay(lead.awayUntil)}
        </Badge>
      ) : null}
      {staff?.mine ? (
        <Badge variant="secondary" className="font-normal">
          {staff.mine === 'lead' ? 'You lead' : 'On your team'}
        </Badge>
      ) : null}
    </div>
  );
}
