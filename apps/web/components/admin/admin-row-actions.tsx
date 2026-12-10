'use client';

import type { ReactNode } from 'react';
import { Loader2, MoreHorizontal, Pencil } from 'lucide-react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';

const iconButtonClass = 'h-8 w-8 p-0 text-muted-foreground hover:text-foreground';

/**
 * The actions at the end of an admin list row: one Edit button, then a "More
 * actions" menu holding everything else (archive, delete, send message…). Pass the
 * menu's `DropdownMenuItem`s as children; give the destructive one
 * `variant="destructive"` and put it last, after a separator.
 */
export function AdminRowActions({
  name,
  onEdit,
  editTitle = 'Edit',
  pending = false,
  disabled = false,
  className,
  children,
}: {
  /** The row's name, used in the buttons' accessible names. */
  name: string;
  /** Omit to show only the menu. */
  onEdit?: () => void;
  /** The Edit button's tooltip, e.g. "Edit classroom". */
  editTitle?: string;
  /** A row action is running: the menu button shows a spinner. */
  pending?: boolean;
  disabled?: boolean;
  className?: string;
  /** The menu items; omit for an Edit-only row. */
  children?: ReactNode;
}) {
  return (
    <div className={cn('flex shrink-0 justify-end gap-1', className)}>
      {onEdit && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={iconButtonClass}
          aria-label={`Edit ${name}`}
          title={editTitle}
          onClick={onEdit}
          disabled={disabled || pending}
        >
          <Pencil className="size-4" />
        </Button>
      )}
      {children && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={iconButtonClass}
              aria-label={`More actions for ${name}`}
              title="More actions"
              aria-busy={pending || undefined}
              disabled={disabled || pending}
            >
              {pending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <MoreHorizontal className="size-4" />
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            {children}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
