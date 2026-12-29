import type { ComponentType } from 'react';
import { cn } from '@iconicedu/ui-web/lib/utils';

/** The icon tile left of a page's title. */
export function PageIcon({
  icon: Icon,
  accent,
}: {
  icon: ComponentType<{ className?: string }>;
  accent: string;
}) {
  return (
    <span
      className={cn(
        'flex size-12 shrink-0 items-center justify-center rounded-2xl',
        accent,
      )}
    >
      <Icon className="size-6" />
    </span>
  );
}
