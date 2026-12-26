import type { ReactNode } from 'react';

export const HOME_CARD = 'min-w-0 rounded-3xl bg-card p-5 shadow-soft sm:p-6';
export const HOME_FOCUS =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';
/** A shortcut, as a link or a button. */
export const HOME_SHORTCUT = `flex h-full min-h-11 w-full items-center gap-2.5 rounded-xl border border-border px-3 py-2.5 text-left text-sm font-medium transition-colors hover:bg-muted/60 ${HOME_FOCUS}`;

export const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

export function HomeHeading({
  greeting,
  today,
  actions,
}: {
  greeting: string;
  today: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 px-1 py-2">
      <div className="min-w-0">
        <h2 className="text-2xl font-semibold tracking-tight text-foreground break-words">
          {greeting}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{today}</p>
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}
