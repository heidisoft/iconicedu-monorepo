import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { fetchLinkPreviewFrom, pinnedLookup } from './link-preview-server';

describe('web link preview pinned fetch', () => {
  let server: Server;
  let port: number;
  const seen: Array<{ url?: string; headers: IncomingHttpHeaders }> = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      seen.push({ url: request.url, headers: request.headers });
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end('<title>Pinned page</title>');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it('connects to the given address and keeps the URL host in the Host header', async () => {
    // .invalid never resolves in DNS: reaching the server proves the address was pinned.
    const response = await fetchLinkPreviewFrom(
      `http://site.invalid:${port}/page`,
      '127.0.0.1',
      {
        signal: new AbortController().signal,
        headers: {},
      },
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('Pinned page');
    expect(seen[0]).toMatchObject({
      url: '/page',
      headers: { host: `site.invalid:${port}` },
    });
  });

  it('answers every lookup with the pinned address', () => {
    const callback = vi.fn();
    pinnedLookup('203.0.113.7')('x.example', { all: true }, callback);
    expect(callback).toHaveBeenCalledWith(null, [{ address: '203.0.113.7', family: 4 }]);
  });
});
