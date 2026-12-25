import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import {
  getAdminActions,
  hasOrgPermission,
} from '@iconicedu/web/lib/admin/org-access.server';
import { Badge } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';

import {
  getDashboardAccountContext,
  getDashboardProfileContext,
} from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import type {
  AdminUserAccessResponse,
  AdminUserFamilyResponse,
  OrgMemberAccessResponse,
} from '@iconicedu/shared-types';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { staffAssignmentsApi } from '@iconicedu/web/lib/api/staff-assignments';
import { tutorOptionsApi } from '@iconicedu/web/lib/api/tutor-options';
import { TutorLessonTally } from '@iconicedu/web/components/admin/tutor-lesson-tally';
import { TutorInviteLink } from '@iconicedu/web/components/admin/tutor-invite-link';
import { TutorOptionsGrid } from '@iconicedu/web/components/admin/tutor-options-grid';
import { enableActivityHistory, enableDedicatedStaff } from '@iconicedu/web/flags';
import { AuditEventList } from '@iconicedu/web/components/audit/audit-event-list';
import { AssignedWorkLists } from '@iconicedu/web/components/admin/assigned-work-lists';
import { MemberAccessSources } from '@iconicedu/web/components/admin/member-access-sources';
import { StaffAwayEditor } from '@iconicedu/web/components/admin/staff-away-editor';
import { StaffHandover } from '@iconicedu/web/components/admin/staff-handover';
import { getAdminUserProfilePreview } from '@iconicedu/web/lib/admin/user-profile-preview';
import { createSupabaseServiceClient } from '@iconicedu/web/lib/supabase/service';
import { UserEditForm } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/[accountId]/user-edit-form';
import type { UserEditInitialData } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/[accountId]/user-edit-form';
import {
  AdminBackLink,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import {
  USER_VIEWS,
  editorListView,
  userListHref,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/user-views';

export const metadata: Metadata = { title: 'Admin · Edit User' };

const KIND_LABEL: Record<string, string> = {
  educator: 'Tutor',
  guardian: 'Parent',
  child: 'Student',
  staff: 'Staff',
  system: 'System',
};

const STATUS_BADGE: Record<string, { label: string; className: string }> = {
  active: {
    label: 'Approved',
    className: 'border-success/30 bg-success/10 text-success',
  },
  pending: {
    label: 'Pending review',
    className: 'border-warning/30 bg-warning/10 text-warning',
  },
  blocked: {
    label: 'Blocked',
    className: 'border-destructive/30 bg-destructive/10 text-destructive',
  },
  unassigned: { label: 'Unassigned', className: 'text-muted-foreground' },
};

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?';
}

export default async function EditUserPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; accountId: string }>;
  searchParams: Promise<{ tab?: string | string[]; from?: string | string[] }>;
}) {
  const { orgSlug, accountId } = await params;
  const { tab, from } = await searchParams;
  const { supabase: sessionClient, account: dashboardAccount } =
    await getDashboardAccountContext(orgSlug);

  // What the reader may do to this person: by role, or through a team that looks after
  // their family or them as a tutor (ADR-037). Nothing shows without view.
  const personAccess = await createApiClient(sessionClient)
    .get<AdminUserAccessResponse>(
      `/admin/users/${dashboardAccount.org_id}/accounts/${encodeURIComponent(accountId)}/access`,
      undefined,
      { cache: 'no-store' },
    )
    .catch(() => null);
  if (!personAccess?.view) notFound();

  // Family links load from apps/api alongside the profile; a failure only
  // affects the Family tab, so it degrades to an error state there.
  const [preview, family] = await Promise.all([
    getAdminUserProfilePreview(accountId, { orgId: dashboardAccount.org_id }),
    createApiClient(sessionClient)
      .get<AdminUserFamilyResponse>(
        `/admin/users/${dashboardAccount.org_id}/accounts/${encodeURIComponent(accountId)}/family`,
      )
      .catch(() => null),
  ]);
  if (!preview) notFound();
  const actions = await getAdminActions(dashboardAccount.org_id);

  const { account, profile } = preview;
  if (!account) notFound();

  const supabase = createSupabaseServiceClient();
  const profileId = profile?.ids.id ?? null;
  const orgId = account.ids.orgId;
  const kind = profile?.kind ?? null;
  // Staff with billing view see a tutor's rates; the API checks the permission each
  // change needs.
  const tutorRatesEnabled = kind === 'educator' && actions.billing.view;

  // What a staff member looks after; undefined leaves the tab out.
  const loadAssignedWork = async () => {
    const { profileResponse } = await getDashboardProfileContext(
      sessionClient,
      dashboardAccount.id,
    );
    const enabled = await enableDedicatedStaff.run({
      identify: { profileId: profileResponse.data?.id },
    });
    if (!enabled) return undefined;
    return staffAssignmentsApi
      .person(createApiClient(sessionClient), dashboardAccount.org_id, accountId)
      .catch(() => null);
  };
  const assignedWork = kind === 'staff' ? await loadAssignedWork() : undefined;
  // Where a staff member's permissions come from (ADR-037): only for roles.manage.
  const memberAccess =
    kind === 'staff' && (await hasOrgPermission(dashboardAccount.org_id, 'roles.manage'))
      ? await createApiClient(sessionClient)
          .get<OrgMemberAccessResponse>(
            `/org-roles/${encodeURIComponent(orgId)}/members/${encodeURIComponent(accountId)}/access`,
            undefined,
            { cache: 'no-store' },
          )
          .catch(() => null)
      : undefined;
  // What this tutor may do themselves (ADR-032); null when it couldn't be read.
  const tutorOptions =
    kind === 'educator' && profileId
      ? await tutorOptionsApi
          .tutor(createApiClient(sessionClient), orgId, profileId)
          .catch(() => null)
      : undefined;
  const historyEnabled = await enableActivityHistory.run({
    identify: {
      profileId: (await getDashboardProfileContext(sessionClient, dashboardAccount.id))
        .profileResponse.data?.id,
    },
  });

  const { data: rawAccount } = await supabase
    .from('accounts')
    .select('primary_role, role_status, email')
    .eq('id', accountId)
    .is('deleted_at', null)
    .maybeSingle<{
      primary_role: string | null;
      role_status: string | null;
      email: string | null;
    }>();

  const childExt = profile?.kind === 'child' ? profile : null;
  const educatorExt = profile?.kind === 'educator' ? profile : null;
  const staffExt = profile?.kind === 'staff' ? profile : null;

  const accountEmail = rawAccount?.email ?? account.contacts.email ?? '';
  const displayName = profile?.profile.displayName ?? (accountEmail || 'Unknown User');

  const initialData: UserEditInitialData = {
    accountId,
    profileId,
    orgId,
    kind,
    email: accountEmail,
    displayName: profile?.profile.displayName ?? '',
    firstName: profile?.profile.firstName ?? '',
    lastName: profile?.profile.lastName ?? '',
    bio: profile?.kind !== 'child' ? (profile?.profile.bio ?? '') : '',
    primaryRole: rawAccount?.primary_role ?? 'unassigned',
    roleStatus: rawAccount?.role_status ?? 'unassigned',
    timezone: profile?.prefs.timezone ?? '',
    countryName: profile?.location?.countryName ?? '',
    // contact, preferences and address — same fields as the user's own settings
    phoneE164: account.contacts.phoneE164 ?? '',
    whatsappE164: account.contacts.whatsappE164 ?? '',
    locale: profile?.prefs.locale ?? '',
    languagesSpoken: profile?.prefs.languagesSpoken ?? [],
    themeKey: profile?.ui?.themeKey ?? '',
    preferredCurrency: profile?.prefs.preferredCurrency ?? '',
    preferredContactChannels: account.contacts.preferredContactChannels ?? [],
    city: profile?.location?.city ?? '',
    region: profile?.location?.region ?? '',
    postalCode: profile?.location?.postalCode ?? '',
    // child-specific
    birthYear: childExt?.birthYear ?? null,
    schoolName: childExt?.schoolName ?? '',
    schoolYear: childExt?.schoolYear ?? '',
    gradeLevel: childExt?.gradeLevel ?? '',
    countryCode: profile?.location?.countryCode ?? '',
    interests: childExt?.interests ?? [],
    strengths: childExt?.strengths ?? [],
    learningPreferences: childExt?.learningPreferences ?? [],
    motivationStyles: childExt?.motivationStyles ?? [],
    communicationStyles: childExt?.communicationStyles ?? [],
    confidenceLevel: childExt?.confidenceLevel ?? '',
    // family links: a student's parents/guardians, a parent's children
    familyMembers: family
      ? profile?.kind === 'child'
        ? family.guardians
        : family.children
      : null,
    // educator-specific
    tutorProfile: educatorExt && {
      ids: educatorExt.ids,
      location: educatorExt.location,
      headline: educatorExt.headline,
      subjects: educatorExt.subjects,
      gradesSupported: educatorExt.gradesSupported,
      featuredVideoIntroUrl: educatorExt.featuredVideoIntroUrl,
      education: educatorExt.education,
      experienceYears: educatorExt.experienceYears,
      certifications: educatorExt.certifications,
      ageGroupsComfortableWith: educatorExt.ageGroupsComfortableWith,
      curriculumTags: educatorExt.curriculumTags,
      availability: educatorExt.availability,
    },
    // staff-specific
    staffProfile: staffExt,
  };

  const status = STATUS_BADGE[initialData.roleStatus] ?? STATUS_BADGE.unassigned;
  // The list the editor was opened from, highlighted in the side menu and
  // used by the back link; a direct link falls back to the person's People view.
  const listView = editorListView(from, kind);
  const facts = [
    { label: 'Email', value: accountEmail },
    { label: 'Country', value: initialData.countryName },
    { label: 'Timezone', value: initialData.timezone },
  ].filter((fact) => fact.value);

  return (
    <AdminPageShell
      title="Edit User"
      menu={<AdminAreaMenu area="users" activeId={listView} />}
    >
      <div className="flex flex-col gap-4">
        <AdminBackLink
          href={userListHref(orgSlug, listView)}
          label={USER_VIEWS[listView].label}
        />
        <header className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary"
          >
            {initials(displayName)}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <h1 className="truncate text-2xl font-semibold tracking-tight">
                {displayName}
              </h1>
              {kind && (
                <Badge variant="secondary" className="shrink-0 font-normal">
                  {KIND_LABEL[kind] ?? kind}
                </Badge>
              )}
              <Badge
                variant="outline"
                className={cn('shrink-0 font-normal', status.className)}
              >
                {status.label}
              </Badge>
            </div>
            {facts.length > 0 && (
              <dl className="mt-0.5 flex min-w-0 flex-wrap items-center text-sm text-muted-foreground">
                {facts.map(({ label, value }, index) => (
                  <div key={label} className="flex min-w-0 items-center">
                    {index > 0 && (
                      <span aria-hidden className="mx-2 text-border">
                        ·
                      </span>
                    )}
                    <dt className="sr-only">{label}</dt>
                    <dd className="truncate">{value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        </header>
      </div>

      <UserEditForm
        orgSlug={orgSlug}
        initialData={initialData}
        initialTab={typeof tab === 'string' ? tab : undefined}
        tutorRatesEnabled={tutorRatesEnabled}
        tutorRatesEditable={actions.billing.settings}
        readOnly={!personAccess.update}
        roleLocked={!personAccess.changeRole}
        lessonsPanel={
          kind === 'educator' && profileId && actions.tutors.lessons ? (
            <TutorLessonTally orgId={orgId} tutorProfileId={profileId} />
          ) : undefined
        }
        selfServicePanel={
          tutorOptions === undefined ? undefined : tutorOptions ? (
            <>
              <TutorOptionsGrid
                orgId={orgId}
                caption="What this tutor may do themselves"
                subjects={tutorOptions.subjects}
                initialRules={tutorOptions.rules}
                canEdit={tutorOptions.canEdit}
                rows={[
                  {
                    key: 'tutor',
                    label: 'All their subjects',
                    scope: 'tutor',
                    tutorProfileId: tutorOptions.tutorProfileId,
                  },
                  ...tutorOptions.subjects.map((subject) => ({
                    key: `tutor-subject:${subject.id}`,
                    label: subject.name,
                    scope: 'tutor_subject' as const,
                    subjectId: subject.id,
                    tutorProfileId: tutorOptions.tutorProfileId,
                  })),
                ]}
              />
              <TutorInviteLink
                orgId={orgId}
                tutorProfileId={tutorOptions.tutorProfileId}
              />
            </>
          ) : (
            <p role="status" className="text-sm text-muted-foreground">
              This could not be loaded. Reload the page to try again.
            </p>
          )
        }
        historyPanel={
          historyEnabled ? (
            <AuditEventList
              path={`/audit/${encodeURIComponent(orgId)}/history/account/${encodeURIComponent(accountId)}`}
              ariaLabel="History"
              emptyTitle="Nothing recorded yet"
              emptyDescription="Changes to this person, their family and their billing appear here."
            />
          ) : undefined
        }
        accessPanel={
          memberAccess === undefined ? undefined : memberAccess ? (
            <MemberAccessSources access={memberAccess} orgSlug={orgSlug} />
          ) : (
            <p role="status" className="text-sm text-muted-foreground">
              This could not be loaded. Reload the page to try again.
            </p>
          )
        }
        assignmentsPanel={
          assignedWork === undefined ? undefined : assignedWork ? (
            <div className="flex flex-col gap-6">
              <AssignedWorkLists work={assignedWork} orgSlug={orgSlug} />
              {assignedWork.canAssign ? (
                <>
                  <StaffHandover orgId={orgId} accountId={accountId} />
                  <StaffAwayEditor
                    orgId={orgId}
                    accountId={accountId}
                    initial={assignedWork.away}
                  />
                </>
              ) : null}
            </div>
          ) : (
            <p role="status" className="text-sm text-muted-foreground">
              This could not be loaded. Reload the page to try again.
            </p>
          )
        }
      />
    </AdminPageShell>
  );
}
