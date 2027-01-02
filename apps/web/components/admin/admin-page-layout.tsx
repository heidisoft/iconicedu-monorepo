import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

import { Button, DashboardHeader } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { AdminMenuPageIcon } from './admin-page-icon';

type AdminPageShellProps = {
  title: string;
  children: ReactNode;
  /** The area's side menu (`AdminAreaMenu`), shown left of the page's content. */
  menu?: ReactNode;
  className?: string;
};

/**
 * The frame every admin page uses: the dashboard header, then the content. With a
 * `menu`, the content sits beside the area's grouped side menu.
 */
export function AdminPageShell({
  title,
  children,
  menu,
  className,
}: AdminPageShellProps) {
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <DashboardHeader title={title} />
      <main
        className={cn(
          'flex w-full min-w-0 max-w-[100rem] flex-1 flex-col gap-6 self-center p-4 sm:p-6 lg:p-8',
          className,
        )}
      >
        {menu ? (
          <div className="grid gap-6 lg:grid-cols-[14rem_minmax(0,1fr)] lg:items-start lg:gap-10">
            {menu}
            <div className="flex min-w-0 flex-col gap-6">{children}</div>
          </div>
        ) : (
          children
        )}
      </main>
    </div>
  );
}

/** The "← Parent" link above a detail page's heading. */
export function AdminBackLink({ href, label }: { href: string; label: string }) {
  return (
    <Button
      asChild
      variant="ghost"
      size="sm"
      className="-ml-2 w-fit text-muted-foreground"
    >
      <Link href={href}>
        <ArrowLeft aria-hidden className="mr-1.5 h-3.5 w-3.5" /> {label}
      </Link>
    </Button>
  );
}

type AdminPageHeadingProps = {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  eyebrow?: ReactNode;
  /** Link back to the parent page, shown above the heading on detail pages. */
  back?: { href: string; label: string };
  /** Status badges shown beside the title, outside the heading itself. */
  badges?: ReactNode;
  /**
   * A decorative mark left of the title, such as a subject's icon. Omitted, an admin
   * page shows the icon its side menu gives it.
   */
  icon?: ReactNode;
  className?: string;
};

/**
 * The heading every admin page starts with: optional back link, the page's icon, its
 * only `h1`, badges, a description and actions on the right.
 */
export function AdminPageHeading({
  title,
  description,
  actions,
  eyebrow,
  back,
  badges,
  icon,
  className,
}: AdminPageHeadingProps) {
  const header = (
    <header
      className={cn(
        'flex min-w-0 flex-col gap-4 sm:flex-row sm:items-start sm:justify-between',
        back ? undefined : className,
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        {icon ? <div aria-hidden>{icon}</div> : <AdminMenuPageIcon />}
        <div className="min-w-0">
          {eyebrow ? (
            <div className="mb-2 text-xs font-medium text-muted-foreground">
              {eyebrow}
            </div>
          ) : null}
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            {badges}
          </div>
          {description ? (
            <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{description}</p>
          ) : null}
        </div>
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </header>
  );

  if (!back) return header;
  return (
    <div className={cn('flex min-w-0 flex-col gap-4', className)}>
      <AdminBackLink href={back.href} label={back.label} />
      {header}
    </div>
  );
}
