export type LinkPreviewMetadata = {
  url: string;
  title: string;
  description?: string;
  imageUrl?: string;
  siteName?: string;
  favicon?: string;
};

const URL_PATTERN = /(https?:\/\/[^\s]+)/i;
const INTERNAL_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa', '.lan'];

/** Resolves a host name to its addresses, so a public name pointing inside is refused. */
export type LinkPreviewHostResolver = (hostname: string) => Promise<string[]>;

/**
 * Fetches `url` by connecting to `address`, an address that already passed the
 * public-address check, keeping the URL's host for TLS and the Host header. With
 * it, a name can't resolve to a public address for the check and a private one
 * for the request (DNS rebinding). It must not follow redirects.
 */
export type LinkPreviewPinnedFetch = (
  url: string,
  address: string,
  init: { signal: AbortSignal; headers: Record<string, string> },
) => Promise<Response>;

const FETCH_TIMEOUT_MS = 5_000;
const MAX_RESPONSE_BYTES = 512 * 1024; // 512KB is ample for <head> metadata
const MAX_REDIRECTS = 3;

const HTML_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&quot;': '"',
  '&#39;': "'",
  '&lt;': '<',
  '&gt;': '>',
};

/** One pass, so `&amp;lt;` becomes `&lt;` (the text), never `<`. */
function decodeHtml(value: string) {
  return value.replace(/&(?:amp|quot|#39|lt|gt);/g, (entity) => HTML_ENTITIES[entity]!);
}

function extractMetaContent(html: string, property: string) {
  const patterns = [
    new RegExp(
      `<meta[^>]+property=["']${property}["'][^>]+content=["']([^"']+)["'][^>]*>`,
      'i',
    ),
    new RegExp(
      `<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${property}["'][^>]*>`,
      'i',
    ),
    new RegExp(
      `<meta[^>]+name=["']${property}["'][^>]+content=["']([^"']+)["'][^>]*>`,
      'i',
    ),
    new RegExp(
      `<meta[^>]+content=["']([^"']+)["'][^>]+name=["']${property}["'][^>]*>`,
      'i',
    ),
  ];

  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match?.[1]) {
      return decodeHtml(match[1].trim());
    }
  }

  return undefined;
}

function extractTitle(html: string) {
  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  return titleMatch?.[1] ? decodeHtml(titleMatch[1].trim()) : undefined;
}

function resolveRelativeUrl(baseUrl: string, candidate?: string) {
  if (!candidate) return undefined;

  try {
    return new URL(candidate, baseUrl).toString();
  } catch {
    return undefined;
  }
}

export function extractFirstUrl(text: string) {
  return text.match(URL_PATTERN)?.[1] ?? null;
}

function ipv4Octets(value: string): number[] | null {
  const parts = value.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : NaN));
  return octets.every((octet) => octet >= 0 && octet <= 255) ? octets : null;
}

function isPublicIpv4([a, b]: number[]): boolean {
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || b === 0)) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

/**
 * Whether an address a host resolved to is on the public internet. IPv6 is
 * allowed only for global unicast (2000::/3) outside the IPv4-mapping and
 * documentation ranges.
 */
export function isPublicAddress(address: string): boolean {
  const octets = ipv4Octets(address);
  if (octets) return isPublicIpv4(octets);
  const value = address.toLowerCase();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(value)?.[1];
  if (mapped) return isPublicAddress(mapped);
  const first = parseInt(value.split(':')[0] || '0', 16);
  return first >= 0x2000 && first <= 0x3fff && !value.startsWith('2001:db8');
}

/**
 * Only plain http(s) on the default port, without credentials, to a host name
 * or a public IPv4 address. Names that are internal by convention and every
 * IPv6 literal are refused.
 */
export function isSafeLinkPreviewUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.port && !['80', '443'].includes(parsed.port)) return false;
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    if (!host || host.startsWith('[') || !host.includes('.')) return false;
    if (INTERNAL_SUFFIXES.some((suffix) => host.endsWith(suffix))) return false;
    const octets = ipv4Octets(host);
    return octets ? isPublicIpv4(octets) : true;
  } catch {
    return false;
  }
}

/**
 * The addresses a URL's host may be fetched from: every one public, or null to
 * refuse. Empty when there is no resolver (the URL check alone applies).
 */
async function vettedAddresses(
  url: string,
  resolveHost?: LinkPreviewHostResolver,
): Promise<string[] | null> {
  if (!resolveHost) return [];
  const host = new URL(url).hostname;
  // An IPv4 literal already passed isSafeLinkPreviewUrl.
  if (ipv4Octets(host)) return [host];
  try {
    const addresses = await resolveHost(host);
    return addresses.length > 0 && addresses.every(isPublicAddress) ? addresses : null;
  } catch {
    return null;
  }
}

/** Reads at most maxBytes from a response body, then aborts — bounds memory/time on huge or slow responses. */
async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    return response.text();
  }

  const decoder = new TextDecoder();
  let received = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    text += decoder.decode(value, { stream: true });
    if (received >= maxBytes) {
      await reader.cancel().catch(() => undefined);
      break;
    }
  }
  return text;
}

/** Fetches a URL, manually following same-safety-class redirects up to a bound so SSRF can't hide behind a hop. */
async function fetchFollowingSafeRedirects(
  startUrl: string,
  signal: AbortSignal,
  options: LinkPreviewFetchOptions,
): Promise<{ response: Response; finalUrl: string } | null> {
  let currentUrl = startUrl;
  const headers = { 'user-agent': 'ICONICEDULinkPreviewBot/1.0' };

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isSafeLinkPreviewUrl(currentUrl)) return null;
    const addresses = await vettedAddresses(currentUrl, options.resolveHost);
    if (!addresses) return null;
    // Pinned to a checked address when the caller can, so a second DNS answer
    // can't send the request somewhere private.
    const response =
      options.fetchFrom && addresses.length
        ? await options.fetchFrom(currentUrl, addresses[0]!, { signal, headers })
        : await fetch(currentUrl, { redirect: 'manual', signal, headers });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) return null;
      const nextUrl = resolveRelativeUrl(currentUrl, location);
      if (!nextUrl || !isSafeLinkPreviewUrl(nextUrl)) return null;
      currentUrl = nextUrl;
      continue;
    }

    return { response, finalUrl: currentUrl };
  }

  return null;
}

function fallbackMetadata(url: string): LinkPreviewMetadata {
  const fallbackHost = new URL(url).hostname.replace(/^www\./, '');
  return {
    url,
    title: fallbackHost,
    siteName: fallbackHost,
    favicon: resolveRelativeUrl(url, '/favicon.ico'),
  };
}

export type LinkPreviewFetchOptions = {
  resolveHost?: LinkPreviewHostResolver;
  fetchFrom?: LinkPreviewPinnedFetch;
};

/**
 * Server callers pass `resolveHost` (Node's DNS lookup) so a public name that
 * points at a private address is refused before each hop, and `fetchFrom` so
 * the request connects to the address that was checked.
 */
export async function fetchLinkPreviewMetadata(
  url: string,
  options: LinkPreviewFetchOptions = {},
): Promise<LinkPreviewMetadata> {
  if (!isSafeLinkPreviewUrl(url)) {
    throw new Error('Unsafe URL for link preview');
  }
  const normalizedUrl = new URL(url).toString();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const result = await fetchFollowingSafeRedirects(
      normalizedUrl,
      controller.signal,
      options,
    );
    if (!result || !result.response.ok) {
      return fallbackMetadata(normalizedUrl);
    }

    const contentType = result.response.headers?.get?.('content-type') ?? '';
    if (contentType && !contentType.toLowerCase().includes('text/html')) {
      return fallbackMetadata(result.finalUrl);
    }

    const html = await readBoundedText(result.response, MAX_RESPONSE_BYTES);
    const ogTitle = extractMetaContent(html, 'og:title');
    const ogDescription = extractMetaContent(html, 'og:description');
    const ogImage = extractMetaContent(html, 'og:image');
    const ogSiteName = extractMetaContent(html, 'og:site_name');
    const metaDescription = extractMetaContent(html, 'description');
    const fallback = fallbackMetadata(result.finalUrl);
    const faviconHref =
      html.match(
        /<link[^>]+rel=["'][^"']*icon[^"']*["'][^>]+href=["']([^"']+)["'][^>]*>/i,
      )?.[1] ?? '/favicon.ico';

    return {
      url: result.finalUrl,
      title: ogTitle ?? extractTitle(html) ?? fallback.title,
      description: ogDescription ?? metaDescription,
      imageUrl: resolveRelativeUrl(result.finalUrl, ogImage),
      siteName: ogSiteName ?? fallback.siteName,
      favicon: resolveRelativeUrl(result.finalUrl, faviconHref),
    };
  } catch {
    return fallbackMetadata(normalizedUrl);
  } finally {
    clearTimeout(timeout);
  }
}
