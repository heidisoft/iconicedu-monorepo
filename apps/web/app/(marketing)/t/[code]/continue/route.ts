import { NextResponse } from 'next/server';
import { isTutorLinkCode, type TutorLinkLandingVM } from '@iconicedu/shared-types';
import { createPublicApiClient } from '@iconicedu/web/lib/api/http-client';
import {
  TUTOR_LINK_COOKIE,
  TUTOR_LINK_COOKIE_MAX_AGE,
} from '@iconicedu/web/lib/booking/tutor-link-cookie';
import { referralRequestOrigin } from '@iconicedu/web/lib/referrals/request-origin';

/** Keeps the tutor's link code through sign-up, then starts sign-up at the academy. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ code: string }> },
) {
  const origin = referralRequestOrigin(request);
  if (request.headers.get('origin') !== origin)
    return new NextResponse(null, { status: 403 });
  const code = (await params).code.toUpperCase();
  if (!isTutorLinkCode(code)) return new NextResponse(null, { status: 404 });
  let landing: TutorLinkLandingVM;
  try {
    landing = await createPublicApiClient().get<TutorLinkLandingVM>(
      `/booking/public/tutor-links/${code}`,
    );
  } catch {
    return new NextResponse(null, { status: 404 });
  }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(landing.orgSlug))
    return new NextResponse(null, { status: 404 });
  const response = NextResponse.redirect(
    new URL(`/${landing.orgSlug}/get-started`, origin),
    303,
  );
  // Not httpOnly: the booking dialog reads it after sign-up (the code isn't secret).
  response.cookies.set(TUTOR_LINK_COOKIE, code, {
    httpOnly: false,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: TUTOR_LINK_COOKIE_MAX_AGE,
  });
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
