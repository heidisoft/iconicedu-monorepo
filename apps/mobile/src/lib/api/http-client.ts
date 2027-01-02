import { supabase } from '@/lib/supabase/client';

function resolveApiBaseUrl(): string {
  const configured = (
    process.env.EXPO_PUBLIC_API_URL ??
    process.env.NEXT_PUBLIC_API_URL ??
    process.env.API_URL ??
    ''
  ).trim();
  if (!configured) {
    throw new Error('Missing required environment variable: API_URL');
  }

  return configured.replace(/\/+$/g, '');
}

async function getAuthHeaders(): Promise<Record<string, string>> {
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

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** The parsed error response, for callers that read a structured refusal. */
    readonly body?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function parseResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as {
      message?: string;
    } | null;
    throw new ApiError(
      errorBody?.message ?? `API error ${response.status}`,
      response.status,
      errorBody ?? undefined,
    );
  }

  if (response.status === 204) {
    return undefined as T;
  }
  // The API sends an empty body when a handler returns null ("nothing visible").
  if (response.headers?.get('content-length') === '0') {
    return null as T;
  }

  return response.json() as Promise<T>;
}

export async function apiPost<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${resolveApiBaseUrl()}${path}`, {
    method: 'POST',
    headers: await getAuthHeaders(),
    body: JSON.stringify(body),
  });

  return parseResponse<T>(response);
}

export async function apiPut<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${resolveApiBaseUrl()}${path}`, {
    method: 'PUT',
    headers: await getAuthHeaders(),
    body: JSON.stringify(body ?? {}),
  });

  return parseResponse<T>(response);
}

export async function apiPatch<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${resolveApiBaseUrl()}${path}`, {
    method: 'PATCH',
    headers: await getAuthHeaders(),
    body: JSON.stringify(body ?? {}),
  });

  return parseResponse<T>(response);
}

export async function apiDelete<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${resolveApiBaseUrl()}${path}`, {
    method: 'DELETE',
    headers: await getAuthHeaders(),
    body: JSON.stringify(body ?? {}),
  });

  return parseResponse<T>(response);
}

export async function apiGet<T>(
  path: string,
  params?: Record<string, string | number | boolean | null | undefined>,
  options?: Pick<RequestInit, 'signal'>,
): Promise<T> {
  const query = new URLSearchParams();
  Object.entries(params ?? {}).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    query.set(key, String(value));
  });

  const url = `${resolveApiBaseUrl()}${path}${query.size ? `?${query.toString()}` : ''}`;
  const response = await fetch(url, {
    ...options,
    method: 'GET',
    headers: await getAuthHeaders(),
  });

  return parseResponse<T>(response);
}

/** Public API reads for invitations before authentication. No session is required. */
export async function apiPublicGet<T>(path: string): Promise<T> {
  return parseResponse<T>(
    await fetch(`${resolveApiBaseUrl()}${path}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    }),
  );
}
