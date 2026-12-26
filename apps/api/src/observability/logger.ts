import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Params } from 'nestjs-pino';

import { getRequestContext } from '@iconicedu/api/observability/request-context';

/**
 * Field names that never reach a log line or an audit record (ADR-031). The audit
 * service drops these keys from what it records; pino redacts them at any depth it
 * is told about below.
 */
export const SENSITIVE_FIELD_NAMES = [
  'password',
  'secret',
  'token',
  'apiKey',
  'api_key',
  'clientSecret',
  'client_secret',
  'accessToken',
  'refreshToken',
  'webhookSecret',
  'authorization',
  'cookie',
  'cardNumber',
  'cvc',
] as const;

export const LOG_REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-internal-token"]',
  'req.headers["stripe-signature"]',
  'res.headers["set-cookie"]',
  ...SENSITIVE_FIELD_NAMES.flatMap((name) => [name, `*.${name}`, `*.*.${name}`]),
];

/** Strips the query string, which can carry link tokens. */
export function pathOnly(url: string | undefined): string {
  return (url ?? '').split('?')[0] ?? '';
}

type Env = Record<string, string | undefined>;

/** pino through nestjs-pino: JSON lines to stdout, joined to requests by request id. */
export function loggerParams(env: Env = process.env): Params {
  const level = env.LOG_LEVEL?.trim() || (env.NODE_ENV === 'test' ? 'silent' : 'info');
  const pretty = env.NODE_ENV === 'development' && env.LOG_PRETTY !== 'false';
  return {
    pinoHttp: {
      level,
      redact: { paths: LOG_REDACT_PATHS, censor: '[redacted]' },
      // Every line, request or not, carries what the request context knows.
      mixin() {
        const context = getRequestContext();
        if (!context) return {};
        return {
          requestId: context.requestId,
          ...(context.authUserId ? { authUserId: context.authUserId } : {}),
          ...(context.route ? { route: context.route } : {}),
        };
      },
      genReqId: (req: IncomingMessage) => {
        const header = req.headers['x-request-id'];
        return typeof header === 'string'
          ? header
          : (getRequestContext()?.requestId ?? '');
      },
      customLogLevel: (_req: IncomingMessage, res: ServerResponse, error?: Error) => {
        if (error || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
      serializers: {
        req: (req: { method?: string; url?: string }) => ({
          method: req.method,
          path: pathOnly(req.url),
        }),
        res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
      },
      autoLogging: {
        ignore: (req: IncomingMessage) => pathOnly(req.url) === '/health',
      },
      ...(pretty
        ? { transport: { target: 'pino-pretty', options: { singleLine: true } } }
        : {}),
    },
  };
}
