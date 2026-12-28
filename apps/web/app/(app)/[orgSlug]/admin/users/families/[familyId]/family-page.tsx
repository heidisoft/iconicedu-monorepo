'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Archive,
  ArchiveRestore,
  History,
  Pencil,
  Plus,
  UserCheck,
  Users,
} from 'lucide-react';
import type {
  AdminFamilyBillingSummaryVM,
  AdminFamilyClassVM,
  AdminFamilyDetailVM,
  AdminFamilyParticipantVM,
} from '@iconicedu/shared-types';
import { Badge, Button, Tabs, TabsContent } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { formatCalendarDay } from '@iconicedu/utils';

import {
  AdminEditorCard,
  AdminEditorTabList,
  useAdminEditorTab,
} from '@iconicedu/web/components/admin/admin-editor-tabs';
import { AdminPageHeading } from '@iconicedu/web/components/admin/admin-page-layout';
import { DedicatedStaffEditor } from '@iconicedu/web/components/admin/dedicated-staff-editor';
import { useAddOn } from '@iconicedu/web/components/admin/admin-area-menu';
import { AuditEventList } from '@iconicedu/web/components/audit/audit-event-list';
import { FamilyMember } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/families/families-table';
import { useFamilyActions } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/families/family-actions';
import {
  ChildRelations,
  FAMILY_RELATION_LABEL,
  useFamilyPeople,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/families/[familyId]/family-people';
import {
  FAMILY_VIEWS,
  type FamilyViewId,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/families/family-views';

const TABS = ['overview', 'staff', 'history'] as const;
const TABS_WITHOUT_STAFF = ['overview', 'history'] as const;

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

function PersonRow({
  person,
  href,
  detail,
  disabled,
  onEdit,
  onRemove,
  children,
}: {
  person: AdminFamilyParticipantVM;
  href: string;
  detail?: React.ReactNode;
  disabled?: boolean;
  onEdit?: () => void;
  onRemove?: () => void;
  children?: React.ReactNode;
}) {
  const name = person.name ?? person.label;
  return (
    <li className="flex flex-col gap-2 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex min-w-0 flex-col gap-0.5">
          <FamilyMember participant={person} />
          {detail ? (
            <span className="pl-6.5 text-xs text-muted-foreground">{detail}</span>
          ) : null}
        </div>
        <div className="flex shrink-0">
          {onEdit ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={disabled}
              aria-label={`Edit ${name}`}
              onClick={onEdit}
            >
              Edit
            </Button>
          ) : null}
          {onRemove ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={disabled}
              aria-label={`Remove ${name}`}
              className="text-destructive hover:text-destructive"
              onClick={onRemove}
            >
              Remove
            </Button>
          ) : null}
          <Button asChild variant="ghost" size="sm">
            <Link href={href}>Open</Link>
          </Button>
        </div>
      </div>
      {children}
    </li>
  );
}

const BILLING_STATUS_LABEL = {
  active: 'Billed monthly',
  paused: 'Billing paused',
  withdrawn: 'Withdrawn',
} as const;

/** The children's classes, each linked to its own page. */
function FamilyClasses({
  classes,
  hrefOf,
}: {
  classes: AdminFamilyClassVM[];
  hrefOf: (row: AdminFamilyClassVM) => string;
}) {
  return (
    <AdminEditorCard title="Classes">
      {classes.length ? (
        <ul className="divide-y">
          {classes.map((row) => (
            <li
              key={`${row.classroomId}:${row.learnerName}`}
              className="flex items-center justify-between gap-3 py-2.5 text-sm"
            >
              <span className="min-w-0">
                <Link
                  href={hrefOf(row)}
                  className="block truncate font-medium hover:underline"
                >
                  {row.title}
                </Link>
                <span className="block truncate text-xs text-muted-foreground">
                  {row.learnerName}
                </span>
              </span>
              {row.archived || row.billingStatus ? (
                <Badge variant="outline" className="shrink-0">
                  {row.archived
                    ? 'Archived'
                    : row.billingStatus && BILLING_STATUS_LABEL[row.billingStatus]}
                </Badge>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No classes yet.</p>
      )}
    </AdminEditorCard>
  );
}

function BillingSummary({
  billing,
  href,
}: {
  billing: AdminFamilyBillingSummaryVM;
  href: string;
}) {
  const classes =
    billing.activeClasses || billing.pausedClasses
      ? [
          plural(billing.activeClasses, 'active class', 'active classes'),
          ...(billing.pausedClasses
            ? [plural(billing.pausedClasses, 'paused class', 'paused classes')]
            : []),
        ].join(' · ')
      : 'No classes booked';
  return (
    <AdminEditorCard
      title="Billing"
      actions={
        <Button asChild variant="outline" size="sm">
          <Link href={href}>Open billing</Link>
        </Button>
      }
    >
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">Classes</dt>
          <dd className="font-medium">{classes}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Bills</dt>
          <dd className={cn('font-medium', billing.unpaidBills && 'text-warning')}>
            {billing.unpaidBills
              ? `${plural(billing.unpaidBills, 'unpaid bill')}${
                  billing.nextDueDate
                    ? `, next due ${formatCalendarDay(billing.nextDueDate)}`
                    : ''
                }`
              : 'Nothing owed'}
          </dd>
        </div>
      </dl>
    </AdminEditorCard>
  );
}

/**
 * A family's page (ADR-040 §1): who is in it, their classes, pending invites, its lead
 * and team, a billing summary for billing staff, and its history. Staff who may edit it
 * change its people here too (ADR-042 §8). The actions match its row in the
 * Families list and show only when the API says the reader may use them.
 */
export function FamilyPage({
  orgId,
  orgSlug,
  family,
  listHref,
  from,
}: {
  orgId: string;
  orgSlug: string;
  family: AdminFamilyDetailVM;
  listHref: string;
  from: FamilyViewId;
}) {
  const router = useRouter();
  // Leads and teams are the Dedicated staff & teams add-on (ADR-040 §8).
  const dedicated = useAddOn('dedicated_staff');
  const [tab, changeTab] = useAdminEditorTab<(typeof TABS)[number]>(
    dedicated ? TABS : TABS_WITHOUT_STAFF,
    'overview',
  );
  const actions = useFamilyActions(orgId, () => router.refresh());
  const people = useFamilyPeople(orgId, orgSlug, family, () => router.refresh());
  const editable = family.people !== null;
  const archived = Boolean(family.archivedAt);
  const pending = actions.pendingFamilyId === family.familyId;
  const personHref = (accountId: string) =>
    `/${orgSlug}/admin/users/${encodeURIComponent(accountId)}`;
  /** Edit and Remove, for a reader who may change this family's people. */
  const personActions = (accountId: string) => {
    const details = people.detailsOf(accountId);
    return details
      ? {
          disabled: people.saving,
          onEdit: () => people.onEdit(details),
          onRemove: () => people.onRemove(details),
        }
      : {};
  };
  const addButton = (role: 'guardian' | 'child') =>
    editable ? (
      <Button
        variant="outline"
        size="sm"
        disabled={people.saving}
        onClick={() => people.onAdd(role)}
      >
        <Plus className="size-4" /> {role === 'guardian' ? 'Add guardian' : 'Add child'}
      </Button>
    ) : undefined;
  const guardianName = new Map(
    family.guardians.map((person) => [person.id, person.name ?? person.label]),
  );
  const childDetail = (childId: string) =>
    family.links
      .filter((link) => link.childId === childId)
      .map(
        (link) =>
          `${FAMILY_RELATION_LABEL[link.relation] ?? 'Linked'}: ${
            guardianName.get(link.guardianId) ?? 'a guardian'
          }`,
      )
      .join(' · ');

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <AdminPageHeading
        back={{ href: listHref, label: FAMILY_VIEWS[from].label }}
        icon={
          <div className="flex size-10 items-center justify-center rounded-full border border-border bg-muted text-muted-foreground">
            <Users className="size-5" />
          </div>
        }
        title={family.displayName}
        badges={
          archived ? (
            <Badge variant="secondary" className="shrink-0">
              Archived {formatCalendarDay(family.archivedAt!.slice(0, 10))}
            </Badge>
          ) : null
        }
        description={`${plural(family.guardians.length, 'guardian')} · ${plural(
          family.children.length,
          'child',
          'children',
        )}`}
        actions={
          <>
            {family.actions.rename ? (
              <Button
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => actions.onRename(family)}
              >
                <Pencil className="size-4" /> Rename
              </Button>
            ) : null}
            {family.actions.archive && archived ? (
              <Button
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => actions.onRestore(family)}
              >
                <ArchiveRestore className="size-4" /> Restore
              </Button>
            ) : null}
            {family.actions.archive && !archived ? (
              <Button
                variant="outline"
                size="sm"
                disabled={pending}
                className="text-destructive hover:text-destructive"
                onClick={() => actions.onArchive(family)}
              >
                <Archive className="size-4" /> Archive
              </Button>
            ) : null}
          </>
        }
      />

      <Tabs value={tab} onValueChange={changeTab} className="gap-0">
        <div className="flex min-w-0 flex-col gap-6">
          <AdminEditorTabList
            label="Family sections"
            groups={[
              [
                { id: 'overview', label: 'Family', icon: Users },
                ...(dedicated
                  ? [{ id: 'staff', label: 'Lead and team', icon: UserCheck }]
                  : []),
              ],
              [{ id: 'history', label: 'History', icon: History }],
            ]}
          />

          <TabsContent value="overview" className="mt-0 flex flex-col gap-4">
            <div className="grid gap-4 lg:grid-cols-2">
              <AdminEditorCard title="Guardians" actions={addButton('guardian')}>
                {family.guardians.length ? (
                  <ul className="divide-y">
                    {family.guardians.map((person) => (
                      <PersonRow
                        key={person.id}
                        person={person}
                        href={personHref(person.id)}
                        detail={person.email}
                        {...personActions(person.id)}
                      />
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">No guardians yet.</p>
                )}
              </AdminEditorCard>
              <AdminEditorCard title="Children" actions={addButton('child')}>
                {family.children.length ? (
                  <ul className="divide-y">
                    {family.children.map((person) => (
                      <PersonRow
                        key={person.id}
                        person={person}
                        href={personHref(person.id)}
                        detail={editable ? undefined : childDetail(person.id)}
                        {...personActions(person.id)}
                      >
                        {editable ? (
                          <ChildRelations
                            family={family}
                            childId={person.id}
                            childName={person.name ?? person.label}
                            disabled={people.saving}
                            onRelate={people.onRelate}
                          />
                        ) : null}
                      </PersonRow>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">No children yet.</p>
                )}
              </AdminEditorCard>
            </div>

            <FamilyClasses
              classes={family.classes}
              hrefOf={(row) =>
                `/${orgSlug}/admin/classrooms/${encodeURIComponent(row.classroomId)}?from=all${
                  family.billing && row.billingStatus ? '&tab=billing' : ''
                }`
              }
            />

            <AdminEditorCard
              title="Invites"
              description="Invites sent to join this family, and what became of them."
            >
              {family.pendingInvites.length ? (
                <ul className="divide-y">
                  {family.pendingInvites.map((invite) => (
                    <li
                      key={invite.id}
                      className="flex items-center justify-between gap-3 py-2.5 text-sm"
                    >
                      <span className="min-w-0 truncate">
                        {invite.invitedEmail ?? invite.invitedPhone ?? 'Invited'}
                        <span className="text-muted-foreground">
                          {' '}
                          · as {invite.invitedRole === 'child' ? 'a child' : 'a guardian'}
                          {' · '}
                          {formatCalendarDay(invite.createdAt.slice(0, 10))}
                        </span>
                      </span>
                      <Badge
                        variant="outline"
                        className={cn(
                          'shrink-0 px-2 text-[11px] capitalize',
                          invite.status === 'pending' &&
                            'border-warning/30 bg-warning/10 text-warning',
                        )}
                      >
                        {invite.status}
                      </Badge>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No invites.</p>
              )}
            </AdminEditorCard>

            {family.billing ? (
              <BillingSummary
                billing={family.billing}
                href={`/${orgSlug}/admin/billing/families?family=${encodeURIComponent(
                  family.familyId,
                )}`}
              />
            ) : null}
          </TabsContent>

          {dedicated ? (
            <TabsContent value="staff" className="mt-0">
              {archived ? (
                <AdminEditorCard>
                  <p className="text-sm text-muted-foreground">
                    Restore this family to change its lead and team.
                  </p>
                </AdminEditorCard>
              ) : (
                <AdminEditorCard>
                  <DedicatedStaffEditor
                    orgId={orgId}
                    target={{ familyId: family.familyId }}
                    teamsHref={`/${orgSlug}/admin/users/teams`}
                    onSaved={() => router.refresh()}
                  />
                </AdminEditorCard>
              )}
            </TabsContent>
          ) : null}

          <TabsContent value="history" className="mt-0">
            {tab === 'history' ? (
              <AuditEventList
                path={`/audit/${encodeURIComponent(orgId)}/history/family/${encodeURIComponent(
                  family.familyId,
                )}`}
                ariaLabel="Family history"
                emptyTitle="Nothing recorded yet"
                emptyDescription="Changes to this family, its people and its staff appear here."
              />
            ) : null}
          </TabsContent>
        </div>
      </Tabs>

      {actions.dialogs}
      {people.dialogs}
    </div>
  );
}
