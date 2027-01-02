import type { Metadata } from 'next';
import { headers, cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';

import OrgGetStartedClient from '@iconicedu/web/app/(auth)/[orgSlug]/get-started/org-get-started-client';
import { MobileAppPrompt } from '@iconicedu/web/app/(auth)/shared/mobile-app-prompt';
import { getAccountByAuthUserIdInOrg } from '@iconicedu/web/lib/accounts/queries/accounts.query';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { enableMobileAppleSignIn, enableMobileGoogleSignIn } from '@iconicedu/web/flags';
import { enableParentReferrals } from '@iconicedu/web/flags';
import {
  PARENT_REFERRAL_COOKIE,
  PARENT_REFERRAL_CANCELLED_COOKIE,
  isParentReferralCode,
} from '@iconicedu/web/lib/referrals/referral-cookie';
import { isMobileOrTablet } from '@iconicedu/web/lib/mobile/detect-mobile';

export const metadata: Metadata = {
  title: 'Get Started | ICONIC Academy',
  description:
    'Create your ICONIC Academy account for your organization and complete onboarding.',
  robots: {
    index: false,
    follow: false,
  },
};

export default async function OrgGetStartedPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ email?: string }>;
}) {
  const { orgSlug } = await params;
  const { email: initialEmail } = await searchParams;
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
    redirect(
      `/auth/callback?resume=1&org=${org.slug}&intent=get-started&source=self-signup`,
    );
  }

  const cookieStore = await cookies();
  const rawReferralCode = cookieStore.get(PARENT_REFERRAL_COOKIE)?.value;
  const referralCode =
    cookieStore.get(PARENT_REFERRAL_CANCELLED_COOKIE)?.value === rawReferralCode
      ? undefined
      : rawReferralCode;
  const referredSignup =
    (await enableParentReferrals()) && isParentReferralCode(referralCode);
  const isMobile = !referredSignup && isMobileOrTablet(await headers());

  const [showGoogleSignIn, showAppleSignIn] = await Promise.all([
    enableMobileGoogleSignIn(),
    enableMobileAppleSignIn(),
  ]);

  return (
    <div className="bg-background flex min-h-svh flex-col items-center justify-center gap-6 p-6 md:p-10">
      <MobileAppPrompt defaultVisible={isMobile} />
      <div className="w-full max-w-sm">
        <OrgGetStartedClient
          orgSlug={org.slug}
          orgName={org.name}
          initialEmail={initialEmail}
          initialReferralCode={referredSignup ? referralCode : undefined}
          enableGoogleSignIn={showGoogleSignIn}
          enableAppleSignIn={showAppleSignIn}
        />
      </div>
    </div>
  );
}
