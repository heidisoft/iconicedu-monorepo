import type { ReactNode } from 'react';
import Link from 'next/link';
import type { StaffAssignedWorkVM, StaffAssignmentRole } from '@iconicedu/shared-types';
import { Badge } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';

const ROW = 'flex min-h-11 items-center gap-3 rounded-xl px-2 py-2';
const FOCUS =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';

function Row({
  href,
  title,
  detail,
  role,
}: {
  /** Omitted when the reader has nowhere to open it. */
  href?: string;
  title: string;
  detail: string | null;
  role: StaffAssignmentRole;
}) {
  const body: ReactNode = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{title}</span>
        {detail ? (
          <span className="block truncate text-xs text-muted-foreground">{detail}</span>
        ) : null}
      </span>
      <Badge variant={role === 'lead' ? 'secondary' : 'outline'} className="font-normal">
        {role === 'lead' ? 'Lead' : 'Team'}
      </Badge>
    </>
  );
  return (
    <li>
      {href ? (
        <Link
          href={href}
          className={cn(ROW, 'transition-colors hover:bg-muted/60', FOCUS)}
        >
          {body}
        </Link>
      ) : (
        <div className={ROW}>{body}</div>
      )}
    </li>
  );
}

function Group({
  title,
  roles,
  empty,
  limit,
  moreHref,
  children,
}: {
  title: string;
  roles: StaffAssignmentRole[];
  empty: string;
  limit: number;
  moreHref?: string;
  children: ReactNode[];
}) {
  const leads = roles.filter((role) => role === 'lead').length;
  return (
    <section aria-label={title} className="min-w-0">
      <h4 className="text-sm font-semibold">
        {title}{' '}
        <span className="font-normal text-muted-foreground">
          {roles.length ? `${roles.length} · ${leads} as lead` : ''}
        </span>
      </h4>
      {roles.length ? (
        <ul className="-mx-2 mt-1 flex flex-col">{children.slice(0, limit)}</ul>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">{empty}</p>
      )}
      {moreHref && roles.length > limit ? (
        <Link
          href={moreHref}
          className={cn(
            'mt-1 inline-block rounded-md text-sm font-medium text-primary hover:underline',
            FOCUS,
          )}
        >
          See all {roles.length}
        </Link>
      ) : null}
    </section>
  );
}

/**
 * The families and classrooms someone looks after. A family opens its first parent's page,
 * a classroom its conversation. A list the reader's role doesn't show is left out.
 */
export function AssignedWorkLists({
  work,
  orgSlug,
  limit = Infinity,
  linkToAll = false,
}: {
  work: StaffAssignedWorkVM;
  orgSlug: string;
  limit?: number;
  /** Links to the reader's own full lists; only for their own work. */
  linkToAll?: boolean;
}) {
  const admin = `/${orgSlug}/admin`;
  return (
    <div className="grid gap-6 md:grid-cols-2">
      {work.families ? (
        <Group
          title="Families"
          roles={work.families.map(({ role }) => role)}
          empty="No families yet."
          limit={limit}
          moreHref={linkToAll ? `${admin}/users/families/mine` : undefined}
        >
          {work.families.map((family) => (
            <Row
              key={family.familyId}
              href={
                family.guardians[0]
                  ? `${admin}/users/${encodeURIComponent(family.guardians[0].accountId)}`
                  : undefined
              }
              title={family.displayName}
              detail={family.guardians.map((g) => g.displayName).join(', ') || null}
              role={family.role}
            />
          ))}
        </Group>
      ) : null}
      {work.classrooms ? (
        <Group
          title="Classrooms"
          roles={work.classrooms.map(({ role }) => role)}
          empty="No classrooms yet."
          limit={limit}
          moreHref={linkToAll ? `${admin}/classrooms/mine` : undefined}
        >
          {work.classrooms.map((classroom) => (
            <Row
              key={classroom.learningSpaceId}
              href={
                classroom.channelId ? `/${orgSlug}/s/${classroom.channelId}` : undefined
              }
              title={classroom.title}
              detail={
                [
                  classroom.subject,
                  // Looked after through a staff team (ADR-036), not assigned directly.
                  classroom.teams?.length
                    ? `Through ${classroom.teams.join(', ')}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ') || null
              }
              role={classroom.role}
            />
          ))}
        </Group>
      ) : null}
    </div>
  );
}
