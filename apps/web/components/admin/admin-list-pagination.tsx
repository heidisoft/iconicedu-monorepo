'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';

/** Page numbers to show, with -1 marking a gap: 1 … 4 5 6 … 12. */
export function adminPageNumbers(current: number, total: number): (number | -1)[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: (number | -1)[] = [1];
  if (current > 3) pages.push(-1);
  for (let p = Math.max(2, current - 1); p <= Math.min(total - 1, current + 1); p++) {
    pages.push(p);
  }
  if (current < total - 2) pages.push(-1);
  pages.push(total);
  return pages;
}

/**
 * The footer of every paged admin list: "Showing 21–40 of 132" and the page
 * buttons, with the current page filled in. Narrow screens get Previous/Next and
 * "Page 2 of 7" instead of the numbers, so the footer never scrolls sideways.
 */
export function AdminListPagination({
  pageIndex,
  pageCount,
  total,
  pageSize,
  onPageChange,
  className,
}: {
  pageIndex: number;
  pageCount: number;
  total: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  className?: string;
}) {
  if (total <= 0) return null;
  const page = Math.min(Math.max(1, pageIndex), Math.max(1, pageCount));
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);

  return (
    <nav
      aria-label="Pagination"
      className={cn(
        'flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t px-4 py-3 sm:px-6',
        className,
      )}
    >
      <p className="text-xs text-muted-foreground">
        Showing{' '}
        <span className="font-medium text-foreground">
          {from}–{to}
        </span>{' '}
        of <span className="font-medium text-foreground">{total}</span>
      </p>
      {pageCount > 1 && (
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 w-8 p-0"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
            aria-label="Previous page"
          >
            <ChevronLeft className="size-4" />
          </Button>
          <span className="px-2 text-xs font-medium sm:hidden" aria-hidden>
            Page {page} of {pageCount}
          </span>
          <div className="hidden items-center gap-1 sm:flex">
            {adminPageNumbers(page, pageCount).map((p, i) =>
              p === -1 ? (
                <span
                  key={`gap-${i}`}
                  className="px-1 text-xs text-muted-foreground"
                  aria-hidden
                >
                  …
                </span>
              ) : (
                <Button
                  key={p}
                  type="button"
                  variant={p === page ? 'default' : 'outline'}
                  size="sm"
                  className="h-8 min-w-8 px-2 text-xs"
                  aria-label={`Page ${p}`}
                  aria-current={p === page ? 'page' : undefined}
                  onClick={() => onPageChange(p)}
                >
                  {p}
                </Button>
              ),
            )}
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 w-8 p-0"
            disabled={page >= pageCount}
            onClick={() => onPageChange(page + 1)}
            aria-label="Next page"
          >
            <ChevronRight className="size-4" />
          </Button>
        </div>
      )}
    </nav>
  );
}
