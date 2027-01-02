import { NextResponse } from 'next/server';

import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';
import { requireAuthedUser } from '@iconicedu/web/lib/auth/requireAuthedUser';
import { resolveEffectiveProfileForAuthUserInOrg } from '@iconicedu/web/lib/family-view/effective-profile';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { isClassRequestIntent, type ClassRequestIntent } from '@iconicedu/shared-types';

type ClassRequestRoutePayload = {
  orgSlug: string;
  requestIntent: ClassRequestIntent;
  studentProfileIds: string[];
  subjects: string[];
  otherSubject?: string | null;
  learningGoals?: string;
  specialRequirements?: string | null;
};

function parsePayload(body: unknown): ClassRequestRoutePayload | null {
  if (!body || typeof body !== 'object') {
    return null;
  }

  const payload = body as Record<string, unknown>;
  const orgSlug = typeof payload.orgSlug === 'string' ? payload.orgSlug.trim() : '';
  const requestIntent = payload.requestIntent;
  const studentProfileIds = Array.isArray(payload.studentProfileIds)
    ? payload.studentProfileIds.filter((id): id is string => typeof id === 'string')
    : [];
  const subjects = Array.isArray(payload.subjects)
    ? payload.subjects.filter((subject): subject is string => typeof subject === 'string')
    : [];
  const otherSubject =
    typeof payload.otherSubject === 'string' ? payload.otherSubject.trim() || null : null;
  const learningGoals =
    typeof payload.learningGoals === 'string' ? payload.learningGoals.trim() : '';
  const specialRequirements =
    typeof payload.specialRequirements === 'string'
      ? payload.specialRequirements.trim()
      : null;

  if (
    !orgSlug ||
    !isClassRequestIntent(requestIntent) ||
    !studentProfileIds.length ||
    !subjects.length
  ) {
    return null;
  }

  return {
    orgSlug,
    requestIntent,
    studentProfileIds,
    subjects,
    otherSubject,
    learningGoals,
    specialRequirements,
  };
}

/**
 * The dashboard's class request. apps/api checks it and opens the request
 * channel (ADR-038 phase 3d); this route only adds the workspace and the
 * profile the person is acting as, which the family-view cookie decides.
 */
export async function POST(request: Request) {
  const payload = parsePayload(await request.json().catch(() => null));
  if (!payload) {
    return NextResponse.json(
      { success: false, message: 'Invalid request payload.' },
      { status: 400 },
    );
  }

  try {
    const supabase = await createSupabaseServerClient();
    const authUser = await requireAuthedUser(supabase);
    const org = await buildOrgBySlug(supabase, payload.orgSlug);
    if (!org) {
      return NextResponse.json(
        { success: false, message: 'Organization not found.' },
        { status: 404 },
      );
    }

    const { effectiveProfile } = await resolveEffectiveProfileForAuthUserInOrg(supabase, {
      authUserId: authUser.id,
      orgId: org.id,
    });
    const result = await createApiClient(supabase).post<{
      success: boolean;
      channelId: string;
    }>('/onboarding/class-request', {
      orgId: org.id,
      requesterProfileId: effectiveProfile.id,
      requestIntent: payload.requestIntent,
      studentProfileIds: payload.studentProfileIds,
      subjects: payload.subjects,
      otherSubject: payload.otherSubject,
      learningGoals: payload.learningGoals,
      specialRequirements: payload.specialRequirements,
    });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        message: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: error instanceof ApiHttpError ? error.status : 500 },
    );
  }
}
