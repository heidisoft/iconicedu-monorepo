import { NextResponse, type NextRequest } from 'next/server';
import { movedBookingPath } from '@iconicedu/web/lib/booking/booking-url';
import { refreshSupabaseSessionWithToken } from '@iconicedu/web/lib/supabase/middleware';
import {
  adminForbiddenPage,
  adminRouteRequirement,
  adminUnavailablePage,
  checkAdminRoute,
} from '@iconicedu/web/lib/admin/admin-route-gate';

function resolveApiUrl(): string | null {
  const configured = (
    process.env.API_URL ??
    process.env.NEXT_PUBLIC_API_URL ??
    ''
  ).trim();
  if (configured) return configured.replace(/\/+$/, '');
  return process.env.NODE_ENV === 'production' ? null : 'http://localhost:3001';
}

/** A complete answer from the middleware, keeping any refreshed session cookies. */
function htmlResponse(html: string, status: number, session: NextResponse) {
  const response = new NextResponse(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-store',
    },
  });
  session.cookies.getAll().forEach((cookie) => response.cookies.set(cookie));
  return response;
}

// flag-exempt: maintenance correction to existing authentication session handling
export async function middleware(request: NextRequest) {
  const booking = movedBookingPath(request.nextUrl);
  if (booking) return NextResponse.redirect(new URL(booking, request.url));

  const { response, accessToken } = await refreshSupabaseSessionWithToken(request);

  // Admin pages are checked before they render: see lib/admin/admin-route-gate.ts.
  // Signed-out visitors pass through, and the page sends them to sign in.
  const requirement = adminRouteRequirement(request.nextUrl.pathname);
  if (!requirement || !accessToken) return response;

  const apiUrl = resolveApiUrl();
  const result = apiUrl
    ? await checkAdminRoute(requirement, accessToken, apiUrl)
    : ({ kind: 'unavailable' } as const);
  if (result.kind === 'deny') {
    return htmlResponse(
      adminForbiddenPage(result.requirement, result.access),
      403,
      response,
    );
  }
  if (result.kind === 'unavailable') {
    return htmlResponse(adminUnavailablePage(requirement.orgSlug), 503, response);
  }
  return response;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|api/webhooks|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
};
