import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fetchLinkPreviewMetadata } from '@iconicedu/utils';
import { fetchLinkPreviewFrom, pinnedLookup } from './link-preview-dns';

describe('link preview pinned fetch', () => {
  let server: Server;
  let port: number;
  const seen: Array<{ url?: string; headers: IncomingHttpHeaders }> = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      seen.push({ url: request.url, headers: request.headers });
      if (request.url === '/moved') {
        response.writeHead(302, { location: 'https://elsewhere.example/next' });
        response.end();
        return;
      }
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end('<html><head><title>Pinned page</title></head></html>');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
  beforeEach(() => (seen.length = 0));

  it('connects to the given address and keeps the URL host in the Host header', async () => {
    // .invalid never resolves in DNS: reaching the server proves the address was pinned.
    const response = await fetchLinkPreviewFrom(
      `http://site.invalid:${port}/page`,
      '127.0.0.1',
      { signal: new AbortController().signal, headers: { 'user-agent': 'spec' } },
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('Pinned page');
    expect(seen).toEqual([
      expect.objectContaining({
        url: '/page',
        headers: expect.objectContaining({
          host: `site.invalid:${port}`,
          'user-agent': 'spec',
        }),
      }),
    ]);
  });

  it('returns a redirect without following it', async () => {
    const response = await fetchLinkPreviewFrom(
      `http://site.invalid:${port}/moved`,
      '127.0.0.1',
      {
        signal: new AbortController().signal,
        headers: {},
      },
    );
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://elsewhere.example/next');
    expect(seen).toHaveLength(1);
  });

  it('answers every lookup with the pinned address, in both callback forms', () => {
    const lookup = pinnedLookup('203.0.113.7');
    const single = jest.fn();
    const all = jest.fn();
    lookup('anything.example', {}, single);
    lookup('anything.example', { all: true }, all);
    expect(single).toHaveBeenCalledWith(null, '203.0.113.7', 4);
    expect(all).toHaveBeenCalledWith(null, [{ address: '203.0.113.7', family: 4 }]);
    const six = jest.fn();
    pinnedLookup('2606:4700::1')('x.example', {}, six);
    expect(six).toHaveBeenCalledWith(null, '2606:4700::1', 6);
  });

  it('sends the preview request through the pinned fetch to the address that was checked, resolving once', async () => {
    let lookups = 0;
    const fetchFrom = jest.fn(
      (url: string, _address: string, init: Parameters<typeof fetchLinkPreviewFrom>[2]) =>
        // The vetted address is public; the spec server stands in for that host.
        fetchLinkPreviewFrom(
          url.replace('https://news.example', `http://site.invalid:${port}`),
          '127.0.0.1',
          init,
        ),
    );
    const metadata = await fetchLinkPreviewMetadata('https://news.example/story', {
      resolveHost: async () => {
        lookups += 1;
        return ['93.184.216.34'];
      },
      fetchFrom,
    });
    expect(metadata.title).toBe('Pinned page');
    expect(lookups).toBe(1);
    expect(fetchFrom).toHaveBeenCalledWith(
      'https://news.example/story',
      '93.184.216.34',
      expect.objectContaining({ headers: expect.any(Object) }),
    );
  });
});
