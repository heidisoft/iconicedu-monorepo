import type { ReactNode } from 'react';
import { Lock } from 'lucide-react';

/**
 * Shows `children` as they are when `allowed`; otherwise read-only, under a note
 * saying why. A disabled fieldset turns off every input and button inside without
 * each editor needing a read-only mode, and `contents` keeps the layout unchanged.
 * Only for display: the server refuses the change either way.
 */
export function PermissionFieldset({
  allowed,
  reason,
  children,
}: {
  allowed: boolean;
  /** Why it is read-only, e.g. "Your role can view tests but not change them." */
  reason: string;
  children: ReactNode;
}) {
  if (allowed) return <>{children}</>;
  return (
    <>
      <p className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
        <Lock className="size-4 shrink-0" aria-hidden />
        {reason}
      </p>
      <fieldset disabled aria-label={reason} className="contents">
        {children}
      </fieldset>
    </>
  );
}
