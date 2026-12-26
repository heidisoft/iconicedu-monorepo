import type { NextRequest } from 'next/server';

const WORKSPACE_HEADER = 'x-iconicedu-workspace';

function firstSegment(pathname: string) {
  return pathname.split('/')[1] ?? '';
}

/**
 * The request's headers plus the workspace it concerns: the page's own, or for an API
 * call the page that made it. It only chooses between workspaces the person already
 * belongs to, so it never grants access; a value sent by the browser is replaced.
 */
export function withRequestWorkspace(
  request: Pick<NextRequest, 'headers' | 'nextUrl'>,
): Headers {
  const headers = new Headers(request.headers);
  let slug = firstSegment(request.nextUrl.pathname);
  if (slug === 'api') {
    const referer = request.headers.get('referer');
    slug =
      referer && URL.canParse(referer) ? firstSegment(new URL(referer).pathname) : '';
  }
  headers.delete(WORKSPACE_HEADER);
  if (/^[a-z0-9-]+$/.test(slug)) headers.set(WORKSPACE_HEADER, slug);
  return headers;
}

/** The workspace address for the current request, or null outside one. */
export async function getRequestWorkspaceSlug(): Promise<string | null> {
  try {
    const { headers } = await import('next/headers');
    return (await headers()).get(WORKSPACE_HEADER);
  } catch {
    return null;
  }
}
