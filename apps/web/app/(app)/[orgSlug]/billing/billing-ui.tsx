import { cn } from '@iconicedu/ui-web/lib/utils';

import { HOME_CARD } from '../home/home-ui';

/** Billing's sections look like Home's; `BILLING_CARD` gives a ui-web Card the same shape. */
export const BILLING_SECTION = HOME_CARD;
export const BILLING_CARD = 'rounded-3xl shadow-soft ring-0';

export function formatDate(date: string) {
  return new Date(`${date.slice(0, 10)}T12:00:00Z`).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** Today where the family is; only for wording, the API decides what is due. */
export const localToday = () => new Date().toLocaleDateString('en-CA');

/** A section's icon, in one of the accent tones. */
export function SectionIcon({
  icon: Icon,
  tone,
}: {
  icon: React.ComponentType<{ className?: string }>;
  tone: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-10 shrink-0 items-center justify-center rounded-full',
        tone,
      )}
    >
      <Icon className="size-5" />
    </span>
  );
}
