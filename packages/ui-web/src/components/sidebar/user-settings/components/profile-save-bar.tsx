import * as React from 'react';

import { cn } from '@iconicedu/ui-web/lib/utils';
import { Button } from '@iconicedu/ui-web/ui/button';

export type ProfileSaveBarProps = {
  /** Whether the section has edits that are not saved yet. */
  dirty: boolean;
  onSave: () => void | Promise<void>;
  /** Restores the last saved values; the Discard button shows only while dirty. */
  onDiscard?: () => void;
  saving?: boolean;
  /** Blocks saving even with edits, e.g. while required fields are empty. */
  saveDisabled?: boolean;
  saveLabel?: string;
  /** Overrides the "Unsaved changes" status, e.g. to name the edited tabs. */
  dirtyMessage?: string;
  className?: string;
};

/**
 * Sticky save bar shared by every editable profile section: a saved/unsaved
 * status on the left, Discard and Save on the right.
 */
export function ProfileSaveBar({
  dirty,
  onSave,
  onDiscard,
  saving = false,
  saveDisabled = false,
  saveLabel = 'Save changes',
  dirtyMessage = 'Unsaved changes',
  className,
}: ProfileSaveBarProps) {
  return (
    <div
      className={cn(
        'sticky bottom-4 z-10 mt-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card/95 px-4 py-3 backdrop-blur transition-colors',
        dirty
          ? 'border-warning/40 shadow-lg shadow-black/5'
          : 'border-border/60 dark:border-white/10',
        className,
      )}
    >
      <p
        className="flex items-center gap-2 text-sm text-muted-foreground"
        aria-live="polite"
      >
        <span
          aria-hidden
          className={cn(
            'h-2 w-2 shrink-0 rounded-full',
            dirty ? 'bg-warning' : 'bg-success',
          )}
        />
        {dirty ? dirtyMessage : 'All changes saved'}
      </p>
      <div className="flex gap-2">
        {dirty && onDiscard && (
          <Button type="button" variant="ghost" disabled={saving} onClick={onDiscard}>
            Discard
          </Button>
        )}
        <Button
          type="button"
          onClick={() => {
            // Sections report their own errors; keep a rejected save from going unhandled.
            Promise.resolve(onSave()).catch(() => undefined);
          }}
          disabled={saving || saveDisabled || !dirty}
        >
          {saving ? 'Saving…' : saveLabel}
        </Button>
      </div>
    </div>
  );
}

/**
 * Tracks whether a section's draft differs from what was last saved.
 * `initial` is the draft built from props: keep it memoised on the source
 * props so a refresh after saving resets the baseline. `apply` writes a
 * draft back into the section's state (used by Discard).
 */
export function useProfileDraft<T>(initial: T, current: T, apply: (draft: T) => void) {
  const [saved, setSaved] = React.useState<T | null>(null);
  React.useEffect(() => {
    setSaved(null);
    apply(initial);
    // `apply` is a state-setter bundle; only a new baseline should re-apply it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial]);
  const baseline = saved ?? initial;
  const dirty = JSON.stringify(current) !== JSON.stringify(baseline);
  return {
    dirty,
    markSaved: setSaved as (draft: T) => void,
    discard: () => apply(baseline),
  };
}
