import { randomUUID } from 'node:crypto';

import { pathOnly } from '@iconicedu/api/observability/logger';
import { runWithRequestContext } from '@iconicedu/api/observability/request-context';

/**
 * A caller's request id is kept only if it looks like one, because it is written
 * to logs and to audit records (ADR-031).
 */
export function acceptedRequestId(value: string | string[] | undefined): string | null {
  const id = typeof value === 'string' ? value.trim() : '';
  return /^[A-Za-z0-9._:-]{1,128}$/.test(id) ? id : null;
}

export function requestContextMiddleware(
  req: {
    headers: Record<string, string | string[] | undefined>;
    method: string;
    originalUrl?: string;
    url: string;
  },
  res: {
    setHeader: (name: string, value: string) => void;
  },
  next: () => void,
) {
  const requestId = acceptedRequestId(req.headers['x-request-id']) ?? randomUUID();

  req.headers['x-request-id'] = requestId;
  res.setHeader('x-request-id', requestId);

  runWithRequestContext(
    {
      requestId,
      method: req.method,
      path: pathOnly(req.originalUrl ?? req.url),
      startedAt: new Date().toISOString(),
    },
    () => next(),
  );
}
