import { NextResponse } from 'next/server';

import type { LoginEligibilityVM } from '@iconicedu/shared-types';
import { ApiHttpError, createPublicApiClient } from '@iconicedu/web/lib/api/http-client';

/**
 * Whether an email may sign in to a workspace: apps/api answers
 * (`POST /accounts/login-eligibility`, ADR-038 phase 4e).
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    orgSlug?: unknown;
    email?: unknown;
  } | null;
  try {
    const result = await createPublicApiClient().post<LoginEligibilityVM>(
      '/accounts/login-eligibility',
      { orgSlug: body?.orgSlug, email: body?.email },
    );
    return NextResponse.json(result);
  } catch (error) {
    const status = error instanceof ApiHttpError ? error.status : 500;
    const message =
      error instanceof ApiHttpError ? error.message : 'Unable to check this account.';
    return NextResponse.json({ eligible: false, message }, { status });
  }
}
