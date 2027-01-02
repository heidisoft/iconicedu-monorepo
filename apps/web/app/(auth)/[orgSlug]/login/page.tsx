import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';

import OrgLoginClient from '@iconicedu/web/app/(auth)/[orgSlug]/login/org-login-client';
import { MobileAppPrompt } from '@iconicedu/web/app/(auth)/shared/mobile-app-prompt';
import { getAccountByAuthUserIdInOrg } from '@iconicedu/web/lib/accounts/queries/accounts.query';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { resolveOrgLoginReason } from '@iconicedu/web/app/(auth)/[orgSlug]/login/login-reason';
import { enableMobileAppleSignIn, enableMobileGoogleSignIn } from '@iconicedu/web/flags';
import { isMobileOrTablet } from '@iconicedu/web/lib/mobile/detect-mobile';

export const metadata: Metadata = {
  title: 'Organization Login | ICONIC Academy',
  description: 'Sign in to your organization workspace on ICONIC Academy.',
  robots: {
    index: false,
    follow: false,
  },
};

export default async function OrgLoginPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams?: Promise<{ reason?: string }>;
}) {
  const { orgSlug } = await params;
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const sessionSupabase = await createSupabaseServerClient();
  // The workspace comes from apps/api's public directory (ADR-038 4d).
  const org = await buildOrgBySlug(sessionSupabase, orgSlug);

  if (!org) {
    notFound();
  }

  const {
    data: { user },
  } = await sessionSupabase.auth.getUser();

  if (user) {
    // Their own account, read with their session (ADR-038 4d).
    const accountResponse = await getAccountByAuthUserIdInOrg(
      sessionSupabase,
      user.id,
      org.id,
    );
    if (accountResponse.data?.org_id) {
      redirect(`/${org.slug}`);
    }
    redirect(`/${org.slug}/get-started`);
  }

  const isMobile = isMobileOrTablet(await headers());

  const [showGoogleSignIn, showAppleSignIn] = await Promise.all([
    enableMobileGoogleSignIn(),
    enableMobileAppleSignIn(),
  ]);

  return (
    <div className="bg-background flex min-h-svh flex-col items-center justify-center gap-6 p-6 md:p-10">
      <MobileAppPrompt defaultVisible={isMobile} />
      <div className="w-full max-w-sm">
        <OrgLoginClient
          orgSlug={org.slug}
          orgName={org.name}
          loginReason={resolveOrgLoginReason(resolvedSearchParams?.reason)}
          enableGoogleSignIn={showGoogleSignIn}
          enableAppleSignIn={showAppleSignIn}
        />
      </div>
    </div>
  );
}
