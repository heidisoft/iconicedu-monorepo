import type { CSSProperties, ReactNode } from 'react';
import { cn } from '@iconicedu/ui-web/lib/utils';

/** Replies shown before "View N earlier replies" when an inline thread is collapsed. */
export const INLINE_THREAD_COLLAPSED_REPLY_LIMIT = 2;

export type ThreadBranchGeometry = {
  /** Horizontal centre of the thread line, in px from the row's left edge. */
  lineX: number;
  /** Indent of the row content; each branch curves from the line to here. */
  gutter: number;
};

/**
 * One row of an inline thread, indented off a vertical thread line that runs
 * from the parent message down to the last reply. A `branch` row curves off
 * the line into its avatar; a `pass` row ("View earlier", an unread divider)
 * lets the line run past. Rows must sit flush against each other (space them
 * with `paddingTop`, not `space-y-*` or margins) so the line never breaks.
 */
export function ThreadBranch({
  kind,
  continues,
  geometry,
  paddingTop = 0,
  branchY,
  className,
  children,
}: {
  kind: 'branch' | 'pass';
  /** The line carries on below this row to a later branch. */
  continues: boolean;
  geometry: ThreadBranchGeometry;
  paddingTop?: number;
  /** Where the curve meets the avatar's centre, in px from the row's top. */
  branchY?: number;
  className?: string;
  children: ReactNode;
}) {
  const style: CSSProperties = { paddingLeft: geometry.gutter, paddingTop };
  return (
    <div className={cn('relative', className)} style={style}>
      {continues ? (
        <span
          aria-hidden
          data-testid="thread-line"
          className="pointer-events-none absolute bottom-0 top-0 w-[1.5px] -translate-x-1/2 bg-border"
          style={{ left: geometry.lineX }}
        />
      ) : null}
      {kind === 'branch' && branchY !== undefined ? (
        <span
          aria-hidden
          data-testid="thread-branch"
          className="pointer-events-none absolute top-0 rounded-bl-xl border-b-[1.5px] border-l-[1.5px] border-border"
          style={{
            left: geometry.lineX - 0.75,
            width: geometry.gutter - geometry.lineX,
            height: branchY,
          }}
        />
      ) : null}
      {children}
    </div>
  );
}

/**
 * Which replies a collapsed thread shows: the latest `limit`, but never hiding
 * a reply the reader must see (the first unread one, or the one a
 * notification pointed at).
 */
export function selectVisibleInlineReplies<T extends { ids: { id: string } }>(input: {
  replies: T[];
  expanded: boolean;
  limit?: number;
  mustShowReplyIds?: Array<string | null | undefined>;
}): { visible: T[]; hiddenCount: number } {
  const { replies, expanded } = input;
  const limit = input.limit ?? INLINE_THREAD_COLLAPSED_REPLY_LIMIT;
  if (expanded || replies.length <= limit) {
    return { visible: replies, hiddenCount: 0 };
  }
  let start = replies.length - limit;
  for (const id of input.mustShowReplyIds ?? []) {
    if (!id) continue;
    const index = replies.findIndex((reply) => reply.ids.id === id);
    if (index >= 0 && index < start) start = index;
  }
  return { visible: replies.slice(start), hiddenCount: start };
}
