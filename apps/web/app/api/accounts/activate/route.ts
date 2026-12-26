import { NextResponse } from 'next/server';
import type { SignInResultVM } from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { buildAuthOnboardingState } from '@iconicedu/web/lib/onboarding/auth-state';
import { getRequestWorkspaceSlug } from '@iconicedu/web/lib/org/request-workspace';
import { resolveDefaultOrgLoginPath } from '@iconicedu/web/lib/org/resolve-auth-path';
import { reportWebObservedError } from '@iconicedu/web/lib/analytics/report-error';

type ActivationIntent = 'login' | 'get-started' | null;

const FALLBACK_PATH = '/i/get-started';

function parseIntent(value: string | null): ActivationIntent {
  if (value === 'login' || value === 'get-started') {
    return value;
  }
  return null;
}

function getStartedPath(slug: string | null | undefined) {
  return slug ? `/${slug}/get-started` : FALLBACK_PATH;
}

/**
 * Signs the person in to a workspace. apps/api links or makes their account
 * (ADR-038 phase 4e); this route only picks where the browser goes next.
 */
export async function POST(request: Request) {
  const sessionSupabase = await createSupabaseServerClient();
  const { data } = await sessionSupabase.auth.getUser();

  if (!data.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const orgSlug = searchParams.get('org')?.trim().toLowerCase() || null;
  const intent = parseIntent(searchParams.get('intent'));

  try {
    const result = await createApiClient(sessionSupabase).post<SignInResultVM>(
      '/accounts/sign-in',
      {
        orgSlug,
        intent,
        preferSlug: orgSlug ? undefined : await getRequestWorkspaceSlug(),
      },
    );

    if (result.status === 'invalid_org') {
      return NextResponse.json({
        status: 'invalid_org',
        onboarding: {
          requiresOrgSetup: false,
          requiresRoleSelection: false,
          destination: await resolveDefaultOrgLoginPath(sessionSupabase),
        },
      });
    }

    if (result.status === 'needs_org_setup') {
      return NextResponse.json({
        status: 'needs_org_setup',
        onboarding: {
          requiresOrgSetup: true,
          requiresRoleSelection: false,
          destination: getStartedPath(result.org?.slug),
        },
      });
    }

    const slug = result.org?.slug ?? null;
    const dashboardPath = slug ? `/${slug}` : FALLBACK_PATH;
    const loginPath = slug ? `/${slug}/login` : FALLBACK_PATH;
    const onboarding = buildAuthOnboardingState(result.account, result.roles);
    if (onboarding.requiresRoleSelection) {
      if (intent === 'get-started') {
        onboarding.destination = getStartedPath(orgSlug ? slug : null);
      } else {
        onboarding.requiresRoleSelection = false;
        onboarding.destination = loginPath;
      }
    } else if (onboarding.destination === '/login/pending-access') {
      onboarding.destination = `${loginPath}/pending-access`;
    } else if (onboarding.destination === '/dashboard') {
      onboarding.destination = dashboardPath;
    }

    return NextResponse.json({
      status: 'active',
      onboarding,
    });
  } catch (error) {
    reportWebObservedError({
      error,
      source: 'web.api.accounts.activate',
      message: 'Failed to activate account',
      distinctId: data.user.id,
      context: {
        orgSlug,
        intent,
      },
    });
    return NextResponse.json({ error: 'Unable to activate account' }, { status: 500 });
  }
}
