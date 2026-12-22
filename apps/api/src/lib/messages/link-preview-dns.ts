import { lookup } from 'node:dns/promises';
import type { LinkPreviewHostResolver } from '@iconicedu/utils';

/** Every address a host resolves to, for the link preview's private-address check. */
export const resolveLinkPreviewHost: LinkPreviewHostResolver = async (hostname) =>
  (await lookup(hostname, { all: true, verbatim: true })).map((entry) => entry.address);
