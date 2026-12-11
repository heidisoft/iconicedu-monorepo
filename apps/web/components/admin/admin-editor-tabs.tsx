'use client';

import * as React from 'react';
import type { LucideIcon } from 'lucide-react';
import { TabsList, TabsTrigger } from '@iconicedu/ui-web';
import { USER_SETTINGS_CARD_CLASS } from '@iconicedu/ui-web/components/sidebar/user-settings/user-settings.theme';
import { cn } from '@iconicedu/ui-web/lib/utils';

export type AdminEditorTab = {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Unsaved changes: a small amber dot. */
  dirty?: boolean;
  /** A validation error on this tab: a small red dot. */
  invalid?: boolean;
};

/**
 * The horizontal section bar every admin editor uses (users, classrooms,
 * channels). Render it inside a `Tabs`; each inner array is a group, and
 * groups are split by a thin divider.
 */
export function AdminEditorTabList({
  label,
  groups,
}: {
  label: string;
  groups: AdminEditorTab[][];
}) {
  const visible = groups.filter((group) => group.length > 0);
  return (
    <nav aria-label={label} className="min-w-0 overflow-x-auto">
      <TabsList
        aria-label={label}
        className="flex h-auto w-full flex-nowrap items-end justify-start gap-1 rounded-none border-b border-border/60 bg-transparent p-0 group-data-horizontal/tabs:h-auto"
      >
        {visible.map((group, index) => (
          <React.Fragment key={group[0].id}>
            {index > 0 && (
              <span
                aria-hidden
                className="mx-2 mb-2.5 h-5 w-px shrink-0 self-end bg-border"
              />
            )}
            {group.map(({ id, label: tabLabel, icon: Icon, dirty, invalid }) => (
              <TabsTrigger
                key={id}
                value={id}
                className="relative h-10 flex-none gap-2 rounded-none border-0 bg-transparent px-3 text-muted-foreground shadow-none outline-none after:hidden hover:text-foreground focus-visible:ring-0 focus-visible:shadow-[inset_0_-2px_0_0_var(--color-ring)] data-[state=active]:bg-transparent data-[state=active]:font-semibold data-[state=active]:text-primary data-[state=active]:shadow-[inset_0_-2px_0_0_var(--color-primary)] dark:data-[state=active]:border-0 dark:data-[state=active]:bg-transparent"
              >
                <Icon aria-hidden />
                {tabLabel}
                {invalid ? (
                  <span
                    title="Needs attention"
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-destructive"
                  >
                    <span className="sr-only">(needs attention)</span>
                  </span>
                ) : (
                  dirty && (
                    <span
                      aria-hidden
                      title="Unsaved changes"
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning"
                    />
                  )
                )}
              </TabsTrigger>
            ))}
          </React.Fragment>
        ))}
      </TabsList>
    </nav>
  );
}

/** A titled section inside an editor tab. */
export function AdminEditorPanel({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-4">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-base font-semibold tracking-tight">{title}</h2>
          {description && (
            <p className="mt-1 text-sm text-muted-foreground">{description}</p>
          )}
        </div>
        {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

/**
 * The card that holds a group of fields in an editor tab, as on the user editor:
 * an optional small title and description, then the fields. Pass `bodyClassName`
 * for a grid, e.g. `ADMIN_EDITOR_FIELD_GRID`.
 */
export function AdminEditorCard({
  title,
  description,
  actions,
  children,
  className,
  bodyClassName,
}: {
  title?: React.ReactNode;
  description?: React.ReactNode;
  /** Buttons beside the title. */
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  const titleId = React.useId();
  return (
    <section
      aria-labelledby={title ? titleId : undefined}
      className={cn(USER_SETTINGS_CARD_CLASS, 'p-4 sm:p-5', className)}
    >
      {(title || actions) && (
        <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            {title && (
              <h3 id={titleId} className="text-sm font-semibold">
                {title}
              </h3>
            )}
            {description && (
              <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>
            )}
          </div>
          {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
        </div>
      )}
      {bodyClassName ? <div className={bodyClassName}>{children}</div> : children}
    </section>
  );
}

/** Two columns of fields from `sm` up: the layout inside most editor cards. */
export const ADMIN_EDITOR_FIELD_GRID = 'grid grid-cols-1 gap-4 sm:grid-cols-2';

/**
 * The open editor tab, kept in `?tab=` so a refresh or a shared link reopens it.
 * Pass `ids` as a module constant: it must keep the same identity.
 */
export function useAdminEditorTab<Tab extends string>(
  ids: readonly Tab[],
  fallback: Tab,
) {
  const [tab, setTab] = React.useState<Tab>(fallback);

  React.useEffect(() => {
    const requested = new URL(window.location.href).searchParams.get('tab');
    if (requested && (ids as readonly string[]).includes(requested)) {
      setTab(requested as Tab);
    }
  }, [ids]);

  const changeTab = React.useCallback(
    (next: string) => {
      if (!(ids as readonly string[]).includes(next)) return;
      setTab(next as Tab);
      const url = new URL(window.location.href);
      if (next === fallback) url.searchParams.delete('tab');
      else url.searchParams.set('tab', next);
      window.history.replaceState(window.history.state, '', url);
    },
    [ids, fallback],
  );

  return [tab, changeTab] as const;
}

/**
 * Classes for an editor's `TabsContent` when every tab stays mounted
 * (`forceMount`), so one Save submits fields from all tabs.
 */
export const ADMIN_EDITOR_TAB_CONTENT_CLASS =
  'mt-0 flex flex-col gap-4 data-[state=inactive]:hidden';
