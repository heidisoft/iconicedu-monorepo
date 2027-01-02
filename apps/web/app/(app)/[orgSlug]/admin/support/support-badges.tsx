import { Lock } from 'lucide-react';
import {
  SUPPORT_PRIORITY_LABELS,
  SUPPORT_STATUS_LABELS,
  type SupportRequestPriority,
  type SupportRequestStatus,
} from '@iconicedu/shared-types';
import { Badge } from '@iconicedu/ui-web';

/** New and open need someone, waiting is on the requester, resolved is done. */
const STATUS_TONE: Record<SupportRequestStatus, string> = {
  new: 'border-action/30 bg-action/10 text-action',
  open: 'border-info/30 bg-info/10 text-info',
  waiting: 'border-warning/30 bg-warning/10 text-warning',
  resolved: 'border-success/30 bg-success/10 text-success',
};

export function SupportStatusBadge({ status }: { status: SupportRequestStatus }) {
  return (
    <Badge variant="outline" className={`font-normal ${STATUS_TONE[status]}`}>
      {SUPPORT_STATUS_LABELS[status]}
    </Badge>
  );
}

/** Only high and urgent stand out; normal and low say nothing. */
export function SupportPriorityBadge({
  priority,
  quiet = false,
}: {
  priority: SupportRequestPriority;
  /** Show normal and low too, in muted text, as a table column does. */
  quiet?: boolean;
}) {
  if (priority === 'urgent' || priority === 'high') {
    return <Badge variant="destructive">{SUPPORT_PRIORITY_LABELS[priority]}</Badge>;
  }
  return quiet ? (
    <span className="text-sm text-muted-foreground">
      {SUPPORT_PRIORITY_LABELS[priority]}
    </span>
  ) : null;
}

export function ConfidentialBadge() {
  return (
    <Badge variant="outline" className="gap-1 font-normal">
      <Lock aria-hidden className="size-3" /> Confidential
    </Badge>
  );
}
