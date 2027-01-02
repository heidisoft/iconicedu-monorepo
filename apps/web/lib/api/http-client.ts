import type { SupabaseClient } from '@supabase/supabase-js';

const DEFAULT_LOCAL_API_URL = 'http://localhost:3001';

function resolveApiUrl(): string {
  const configuredUrl = (
    process.env.API_URL ??
    process.env.NEXT_PUBLIC_API_URL ??
    ''
  ).trim();

  if (configuredUrl) {
    return configuredUrl.replace(/\/+$/, '');
  }

  if (process.env.NODE_ENV !== 'production') {
    return DEFAULT_LOCAL_API_URL;
  }

  throw new Error('API_URL or NEXT_PUBLIC_API_URL is required');
}

type QueryParams = Record<string, string | number | boolean | null | undefined>;

async function getAuthHeaders(supabase: SupabaseClient): Promise<Record<string, string>> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const token = session?.access_token;

  if (!token) {
    throw new Error('Not authenticated');
  }

  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export class ApiHttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    /** The parsed JSON error body, for errors that carry details (e.g. 402 join coverage). */
    public readonly body?: unknown,
  ) {
    super(message);
    this.name = 'ApiHttpError';
  }
}

async function parseResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as {
      message?: string;
    } | null;
    throw new ApiHttpError(
      response.status,
      errorBody?.message ?? `API error ${response.status}`,
      errorBody ?? undefined,
    );
  }

  const contentLength = response.headers.get('content-length');
  const contentType = response.headers.get('content-type') ?? '';
  if (
    response.status === 204 ||
    contentLength === '0' ||
    !contentType.includes('application/json')
  ) {
    return undefined as T;
  }

  return response.json() as Promise<T>;
}

export function createApiClient(supabase: SupabaseClient) {
  return createHttpClient(() => getAuthHeaders(supabase));
}

/**
 * Passes a third-party callback (a provider webhook) to apps/api unchanged: the
 * exact body bytes and the headers its signature depends on. The API's answer
 * comes back as it is, so the caller sees the same status and body.
 */
export async function relayToApi(
  path: string,
  input: { body: string; headers: Headers },
): Promise<Response> {
  const headers = new Headers();
  input.headers.forEach((value, key) => {
    // Hop-by-hop and length headers belong to this request, not the relayed one.
    if (!['host', 'connection', 'content-length', 'transfer-encoding'].includes(key)) {
      headers.set(key, value);
    }
  });
  return fetch(`${resolveApiUrl()}${path}`, {
    method: 'POST',
    headers,
    body: input.body,
    cache: 'no-store',
  });
}

/** Use only for API endpoints whose controllers explicitly allow anonymous access. */
export function createPublicApiClient(accessToken?: string | null) {
  return createHttpClient(async () => ({
    'Content-Type': 'application/json',
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
  }));
}

function createHttpClient(getHeaders: () => Promise<Record<string, string>>) {
  const apiUrl = resolveApiUrl();

  async function getResponse(
    path: string,
    params?: QueryParams,
    options?: Pick<RequestInit, 'cache'>,
  ): Promise<Response> {
    const query = new URLSearchParams();
    Object.entries(params ?? {}).forEach(([key, value]) => {
      if (value === undefined || value === null || value === '') return;
      query.set(key, String(value));
    });

    const url = `${apiUrl}${path}${query.size ? `?${query.toString()}` : ''}`;
    return fetch(url, {
      ...options,
      method: 'GET',
      headers: await getHeaders(),
    });
  }

  async function get<T>(...args: Parameters<typeof getResponse>): Promise<T> {
    return parseResponse<T>(await getResponse(...args));
  }

  async function getText(...args: Parameters<typeof getResponse>): Promise<string> {
    const response = await getResponse(...args);
    if (!response.ok) await parseResponse(response);
    return response.text();
  }

  /** A binary download (a PDF, for example); errors still carry the API's message. */
  async function getBlob(...args: Parameters<typeof getResponse>): Promise<Blob> {
    const response = await getResponse(...args);
    if (!response.ok) await parseResponse(response);
    return response.blob();
  }

  async function post<T>(path: string, body: unknown): Promise<T> {
    const response = await fetch(`${apiUrl}${path}`, {
      method: 'POST',
      headers: await getHeaders(),
      body: JSON.stringify(body),
    });

    return parseResponse<T>(response);
  }

  async function put<T>(path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${apiUrl}${path}`, {
      method: 'PUT',
      headers: await getHeaders(),
      body: JSON.stringify(body ?? {}),
    });

    return parseResponse<T>(response);
  }

  async function patch<T>(path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${apiUrl}${path}`, {
      method: 'PATCH',
      headers: await getHeaders(),
      body: JSON.stringify(body ?? {}),
    });

    return parseResponse<T>(response);
  }

  async function del<T>(path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${apiUrl}${path}`, {
      method: 'DELETE',
      headers: await getHeaders(),
      body: JSON.stringify(body ?? {}),
    });

    return parseResponse<T>(response);
  }

  return { get, getText, getBlob, post, put, patch, delete: del };
}
