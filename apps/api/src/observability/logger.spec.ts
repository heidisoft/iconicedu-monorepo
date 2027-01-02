import pino from 'pino';
import { Writable } from 'node:stream';
import { LOG_REDACT_PATHS, loggerParams, pathOnly } from './logger';
import { acceptedRequestId } from './request-context.middleware';
import { runWithRequestContext } from './request-context';

function capture() {
  const lines: Array<Record<string, unknown>> = [];
  const stream = new Writable({
    write(chunk, _encoding, done) {
      lines.push(JSON.parse(String(chunk)) as Record<string, unknown>);
      done();
    },
  });
  return { lines, stream };
}

/** A logger built from the same options the API uses, writing to memory. */
function logger(env: Record<string, string>) {
  const params = loggerParams(env).pinoHttp as pino.LoggerOptions;
  const { lines, stream } = capture();
  return { log: pino({ ...params, transport: undefined }, stream), lines };
}

describe('loggerParams', () => {
  it('is silent under test unless a level is set', () => {
    expect(
      (loggerParams({ NODE_ENV: 'test' }).pinoHttp as pino.LoggerOptions).level,
    ).toBe('silent');
    expect(
      (
        loggerParams({ NODE_ENV: 'production', LOG_LEVEL: 'warn' })
          .pinoHttp as pino.LoggerOptions
      ).level,
    ).toBe('warn');
  });

  it('writes JSON with the request id and redacts secrets', () => {
    const { log, lines } = logger({ NODE_ENV: 'production' });
    runWithRequestContext({ requestId: 'req-42', authUserId: 'user-1' }, () =>
      log.info(
        {
          req: {
            method: 'GET',
            url: '/x?token=t',
            headers: { authorization: 'Bearer abc' },
          },
          upstream: { authorization: 'Bearer abc' },
          body: { apiKey: 'sk_live_x' },
        },
        'hello',
      ),
    );
    expect(lines[0]).toMatchObject({
      msg: 'hello',
      requestId: 'req-42',
      authUserId: 'user-1',
      // Requests log only their method and path: no headers, no query string.
      req: { method: 'GET', path: '/x' },
      upstream: { authorization: '[redacted]' },
      body: { apiKey: '[redacted]' },
    });
    expect(lines[0]?.req).not.toHaveProperty('headers');
  });

  it('only pretty-prints in development', () => {
    expect(loggerParams({ NODE_ENV: 'production' }).pinoHttp).not.toHaveProperty(
      'transport',
    );
    expect(loggerParams({ NODE_ENV: 'development' }).pinoHttp).toHaveProperty(
      'transport',
    );
  });

  it('redacts the auth headers', () => {
    expect(LOG_REDACT_PATHS).toEqual(
      expect.arrayContaining(['req.headers.authorization', 'req.headers.cookie']),
    );
  });
});

describe('pathOnly', () => {
  it('drops the query string, which may carry link tokens', () => {
    expect(pathOnly('/live/join?linkToken=secret')).toBe('/live/join');
    expect(pathOnly(undefined)).toBe('');
  });
});

describe('acceptedRequestId', () => {
  it('keeps a well-formed request id and refuses anything else', () => {
    expect(acceptedRequestId('abc-123_DEF.4:5')).toBe('abc-123_DEF.4:5');
    expect(acceptedRequestId('bad id\nwith newline')).toBeNull();
    expect(acceptedRequestId('x'.repeat(129))).toBeNull();
    expect(acceptedRequestId(['a', 'b'])).toBeNull();
    expect(acceptedRequestId(undefined)).toBeNull();
  });
});
