import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, Clock, Mail, MapPin } from 'lucide-react';
import { Button, Badge } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';

import { getDashboardAccountContext } from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import type { AdminUserFamilyResponse } from '@iconicedu/shared-types';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { getAdminUserProfilePreview } from '@iconicedu/web/lib/admin/user-profile-preview';
import { createSupabaseServiceClient } from '@iconicedu/web/lib/supabase/service';
import { UserEditForm } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/[accountId]/user-edit-form';
import type { UserEditInitialData } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/[accountId]/user-edit-form';
import { AdminPageShell } from '@iconicedu/web/components/admin/admin-page-layout';
import { enableTutoringBooking } from '@iconicedu/web/flags';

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
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const { orgSlug, accountId } = await params;
  const { tab } = await searchParams;
  const { supabase: sessionClient, account: dashboardAccount } =
    await getDashboardAccountContext(orgSlug);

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

  const { account, profile } = preview;
  if (!account) notFound();

  const supabase = createSupabaseServiceClient();
  const profileId = profile?.ids.id ?? null;
  const orgId = account.ids.orgId;
  const kind = profile?.kind ?? null;
  // Staff see a tutor's rates once tutoring booking is on; the API checks billing permission.
  const tutorRatesEnabled =
    kind === 'educator' && (await enableTutoringBooking.run({ identify: { orgId } }));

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
  const facts = [
    { icon: Mail, label: 'Email', value: accountEmail },
    { icon: MapPin, label: 'Country', value: initialData.countryName },
    { icon: Clock, label: 'Timezone', value: initialData.timezone },
  ].filter((fact) => fact.value);

  return (
    <AdminPageShell title="Edit User" className="max-w-6xl">
      <div className="flex flex-col gap-3">
        <Button
          asChild
          variant="ghost"
          size="sm"
          className="-ml-2 w-fit text-muted-foreground"
        >
          <Link href={`/${orgSlug}/admin/users`}>
            <ArrowLeft className="mr-1.5 h-3.5 w-3.5" /> Users
          </Link>
        </Button>
        <header className="flex min-w-0 items-start gap-4 rounded-2xl border border-border/60 bg-card/70 p-4 sm:p-5 dark:border-white/10">
          <span
            aria-hidden
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary/10 text-base font-semibold text-primary sm:h-14 sm:w-14 sm:text-lg"
          >
            {initials(displayName)}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-xl font-semibold tracking-tight sm:text-2xl">
                {displayName}
              </h1>
              {kind && (
                <Badge variant="outline" className="shrink-0">
                  {KIND_LABEL[kind] ?? kind}
                </Badge>
              )}
              <Badge variant="outline" className={cn('shrink-0', status.className)}>
                {status.label}
              </Badge>
            </div>
            <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
              {facts.map(({ icon: Icon, label, value }) => (
                <div key={label} className="flex min-w-0 items-center gap-1.5">
                  <dt>
                    <Icon className="h-3.5 w-3.5" aria-hidden />
                    <span className="sr-only">{label}</span>
                  </dt>
                  <dd className="truncate">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </header>
      </div>

      <UserEditForm
        orgSlug={orgSlug}
        initialData={initialData}
        initialTab={typeof tab === 'string' ? tab : undefined}
        tutorRatesEnabled={tutorRatesEnabled}
      />
    </AdminPageShell>
  );
}
