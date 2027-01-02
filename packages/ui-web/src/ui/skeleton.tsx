import { cn } from '@iconicedu/ui-web/lib/utils';

function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="skeleton"
      className={cn('bg-foreground/8 rounded-xl animate-pulse', className)}
      {...props}
    />
  );
}

export { Skeleton };
