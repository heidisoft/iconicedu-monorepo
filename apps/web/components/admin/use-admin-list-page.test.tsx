import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  clearAdminListPageCache,
  useAdminListPage,
} from '@iconicedu/web/components/admin/use-admin-list-page';

const ENDPOINT = '/api/admin/spaces/list';

function respond(rows: string[], total = rows.length) {
  return {
    ok: true,
    json: async () => ({ success: true, rows, total, pageCount: 1 }),
  } as Response;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

afterEach(() => {
  vi.restoreAllMocks();
  clearAdminListPageCache();
});

describe('useAdminListPage', () => {
  it('waits until enabled, then loads the page', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(respond(['a']));
    const { result, rerender } = renderHook(
      ({ enabled }) =>
        useAdminListPage<string>({
          endpoint: ENDPOINT,
          query: 'page=1',
          enabled,
          errorMessage: 'x',
        }),
      { initialProps: { enabled: false } },
    );
    expect(fetchMock).not.toHaveBeenCalled();

    rerender({ enabled: true });

    await waitFor(() => expect(result.current.rows).toEqual(['a']));
    expect(fetchMock).toHaveBeenCalledWith(`${ENDPOINT}?page=1`);
  });

  it('shows the server-loaded page at once without fetching it again', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(respond(['b']));
    const initialPage = {
      query: 'page=1',
      page: { rows: ['server'], total: 1, pageCount: 1 },
    };
    const { result, rerender } = renderHook(
      ({ enabled, query }) =>
        useAdminListPage<string>({
          endpoint: ENDPOINT,
          query,
          enabled,
          errorMessage: 'x',
          initialPage,
        }),
      { initialProps: { enabled: false, query: 'page=1' } },
    );
    expect(result.current.rows).toEqual(['server']);
    expect(result.current.loading).toBe(false);

    rerender({ enabled: true, query: 'page=1' });
    await act(async () => {});
    expect(result.current.rows).toEqual(['server']);
    expect(fetchMock).not.toHaveBeenCalled();

    // Another query fetches as usual.
    rerender({ enabled: true, query: 'page=2' });
    await waitFor(() => expect(result.current.rows).toEqual(['b']));
    expect(fetchMock).toHaveBeenCalledWith(`${ENDPOINT}?page=2`);
  });

  it('fetches when saved filters ask for another page than the server loaded', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(respond(['saved']));
    const { result } = renderHook(() =>
      useAdminListPage<string>({
        endpoint: ENDPOINT,
        query: 'page=3',
        enabled: true,
        errorMessage: 'x',
        initialPage: {
          query: 'page=1',
          page: { rows: ['server'], total: 1, pageCount: 1 },
        },
      }),
    );
    await waitFor(() => expect(result.current.rows).toEqual(['saved']));
    expect(fetchMock).toHaveBeenCalledWith(`${ENDPOINT}?page=3`);
  });

  it('shows a page seen before at once, then refreshes it', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(respond(['first']));
    const first = renderHook(() =>
      useAdminListPage<string>({
        endpoint: ENDPOINT,
        query: 'page=1',
        enabled: true,
        errorMessage: 'x',
      }),
    );
    await waitFor(() => expect(first.result.current.rows).toEqual(['first']));
    first.unmount();

    const later = deferred<Response>();
    vi.spyOn(globalThis, 'fetch').mockReturnValue(later.promise);
    const second = renderHook(() =>
      useAdminListPage<string>({
        endpoint: ENDPOINT,
        query: 'page=1',
        enabled: true,
        errorMessage: 'x',
      }),
    );

    expect(second.result.current.rows).toEqual(['first']);
    expect(second.result.current.loading).toBe(false);

    await act(async () => later.resolve(respond(['fresh'])));
    expect(second.result.current.rows).toEqual(['fresh']);
  });

  it('ignores a slower, older response once a newer query has answered', async () => {
    const slow = deferred<Response>();
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) =>
      String(url).includes('search=al') && !String(url).includes('search=alg')
        ? slow.promise
        : Promise.resolve(respond(['algebra'])),
    );
    const { result, rerender } = renderHook(
      ({ query }) =>
        useAdminListPage<string>({
          endpoint: ENDPOINT,
          query,
          enabled: true,
          errorMessage: 'x',
        }),
      { initialProps: { query: 'search=al' } },
    );

    rerender({ query: 'search=alg' });
    await waitFor(() => expect(result.current.rows).toEqual(['algebra']));

    await act(async () => slow.resolve(respond(['stale'])));
    expect(result.current.rows).toEqual(['algebra']);
  });

  it('reload drops cached pages and refetches', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(respond(['a', 'b']))
      .mockResolvedValueOnce(respond(['a']));
    const { result } = renderHook(() =>
      useAdminListPage<string>({
        endpoint: ENDPOINT,
        query: 'page=1',
        enabled: true,
        errorMessage: 'x',
      }),
    );
    await waitFor(() => expect(result.current.rows).toEqual(['a', 'b']));

    await act(() => result.current.reload());

    expect(result.current.rows).toEqual(['a']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('reports an error when nothing is cached', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      json: async () => ({ success: false, message: 'Nope' }),
    } as Response);
    const { result } = renderHook(() =>
      useAdminListPage<string>({
        endpoint: ENDPOINT,
        query: 'page=1',
        enabled: true,
        errorMessage: 'x',
      }),
    );

    await waitFor(() => expect(result.current.error).toBe('Nope'));
    expect(result.current.loading).toBe(false);
  });
});
