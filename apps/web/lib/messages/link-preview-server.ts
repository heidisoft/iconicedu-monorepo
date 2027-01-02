import 'server-only';
import { lookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { Readable } from 'node:stream';
import type { LinkPreviewHostResolver, LinkPreviewPinnedFetch } from '@iconicedu/utils';

// Same as apps/api/src/lib/messages/link-preview-dns.ts: the composer's preview
// route runs on the web server, so it needs its own Node copy.

/** Every address a host resolves to, for the link preview's private-address check. */
export const resolveLinkPreviewHost: LinkPreviewHostResolver = async (hostname) =>
  (await lookup(hostname, { all: true, verbatim: true })).map((entry) => entry.address);

/** Answers every lookup with the one address that passed the check. */
export function pinnedLookup(address: string): LookupFunction {
  const family = isIP(address) === 6 ? 6 : 4;
  return (_hostname, options, callback) => {
    if (options.all) callback(null, [{ address, family }]);
    else callback(null, address, family);
  };
}

/**
 * Fetches a link preview page from the address that passed the public-address
 * check, so DNS can't answer the check with a public address and the request
 * with a private one. The URL's host still names the site for TLS (SNI and the
 * certificate) and the Host header. Redirects are returned, not followed.
 */
export const fetchLinkPreviewFrom: LinkPreviewPinnedFetch = (url, address, init) =>
  new Promise((resolve, reject) => {
    const target = new URL(url);
    const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
    const request = send(
      target,
      {
        method: 'GET',
        headers: init.headers,
        signal: init.signal,
        lookup: pinnedLookup(address),
      },
      (response) => {
        const headers = new Headers();
        for (const [name, value] of Object.entries(response.headers)) {
          if (Array.isArray(value)) for (const item of value) headers.append(name, item);
          else if (value !== undefined) headers.set(name, value);
        }
        const status = response.statusCode ?? 502;
        const bodyless =
          status < 200 ||
          status === 204 ||
          status === 304 ||
          (status >= 300 && status < 400);
        if (bodyless) response.resume();
        resolve(
          new Response(
            bodyless
              ? null
              : (Readable.toWeb(response) as unknown as ReadableStream<Uint8Array>),
            { status: status < 200 ? 502 : status, headers },
          ),
        );
      },
    );
    request.on('error', reject);
    request.end();
  });
