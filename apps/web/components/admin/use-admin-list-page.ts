'use client';

import * as React from 'react';

export type ListPage<Row> = { rows: Row[]; total: number; pageCount: number };

/** Loads one page; the default reads a `{ success, rows, total, pageCount }` web route. */
export type ListPageLoader<Row> = (
  endpoint: string,
  query: string,
) => Promise<ListPage<Row>>;

type ListResponse<Row> = Partial<ListPage<Row>> & {
  success?: boolean;
  message?: string;
};

// Recently seen pages, so going back a page or returning to a view shows at once
// while it refreshes. Small and per tab; it holds only what the admin already saw.
const MAX_CACHED_PAGES = 40;
const pageCache = new Map<string, ListPage<unknown>>();

function remember(key: string, page: ListPage<unknown>) {
  pageCache.delete(key);
  pageCache.set(key, page);
  if (pageCache.size > MAX_CACHED_PAGES) {
    pageCache.delete(pageCache.keys().next().value!);
  }
}

/** Drops every cached page of a list, e.g. after a row is created, changed or removed. */
export function forgetAdminListPages(endpoint: string) {
  for (const key of pageCache.keys()) {
    if (key.startsWith(`${endpoint}?`)) pageCache.delete(key);
  }
}

/** Test hook: start each test with an empty cache. */
export function clearAdminListPageCache() {
  pageCache.clear();
}

async function loadFromWebRoute<Row>(url: string, errorMessage: string) {
  const response = await fetch(url);
  const json = (await response.json()) as ListResponse<Row>;
  if (!response.ok || !json.success) throw new Error(json.message ?? errorMessage);
  return {
    rows: json.rows ?? [],
    total: json.total ?? 0,
    pageCount: json.pageCount ?? 1,
  } satisfies ListPage<Row>;
}

/**
 * Loads one page of an admin list from a `{ success, rows, total, pageCount }`
 * endpoint. A page seen before shows straight away and refreshes in the
 * background; a response that arrives after a newer request is ignored, so fast
 * typing never shows an older search's rows.
 */
export function useAdminListPage<Row>({
  endpoint,
  query,
  enabled,
  errorMessage,
  loadPage,
  initialPage,
}: {
  /** e.g. `/api/admin/spaces/list`, or an `apps/api` path with `loadPage`. */
  endpoint: string;
  /** The full query string, page included. */
  query: string;
  /** False until saved filters are restored, so the wrong page is never requested. */
  enabled: boolean;
  errorMessage: string;
  /** How to fetch a page, e.g. through the `apps/api` client; keep it stable. */
  loadPage?: ListPageLoader<Row>;
  /**
   * A page the server already loaded, with the query it answers. It shows on the
   * first render and stands in for the first request when that request asks for
   * the same query.
   */
  initialPage?: { query: string; page: ListPage<Row> } | null;
}) {
  const key = `${endpoint}?${query}`;
  // Used once: later visits to the same query fetch afresh. Kept out of `pageCache`
  // until the browser runs, because the module cache is shared on the server.
  const serverPage = React.useRef(
    initialPage
      ? { key: `${endpoint}?${initialPage.query}`, page: initialPage.page }
      : null,
  );
  const serverPageFor = (forKey: string) =>
    serverPage.current?.key === forKey ? serverPage.current.page : undefined;
  const [page, setPage] = React.useState<ListPage<Row>>(
    () =>
      serverPageFor(key) ??
      (pageCache.get(key) as ListPage<Row> | undefined) ?? {
        rows: [],
        total: 0,
        pageCount: 1,
      },
  );
  const [loading, setLoading] = React.useState(
    () => !serverPageFor(key) && !pageCache.has(key),
  );
  const [error, setError] = React.useState<string | null>(null);
  const latestRequest = React.useRef(0);

  const load = React.useCallback(async () => {
    const requestId = ++latestRequest.current;
    const fromServer = serverPage.current;
    serverPage.current = null;
    if (fromServer?.key === key) {
      remember(key, fromServer.page as ListPage<unknown>);
      setPage(fromServer.page);
      setLoading(false);
      setError(null);
      return;
    }
    const cached = pageCache.get(key) as ListPage<Row> | undefined;
    if (cached) {
      setPage(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const next = loadPage
        ? await loadPage(endpoint, query)
        : await loadFromWebRoute<Row>(key, errorMessage);
      remember(key, next as ListPage<unknown>);
      if (requestId === latestRequest.current) setPage(next);
    } catch (err) {
      if (requestId === latestRequest.current && !cached) {
        setError(err instanceof Error ? err.message : errorMessage);
      }
    } finally {
      if (requestId === latestRequest.current) setLoading(false);
    }
  }, [key, endpoint, query, loadPage, errorMessage]);

  React.useEffect(() => {
    if (enabled) void load();
  }, [enabled, load]);

  /** Refetch after a change, dropping this list's cached pages first. */
  const reload = React.useCallback(() => {
    forgetAdminListPages(endpoint);
    return load();
  }, [endpoint, load]);

  return { ...page, loading, error, reload };
}
