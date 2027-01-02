'use client';

import * as React from 'react';

type ListState = { search: string; pageIndex: number };

// flag-exempt: Restores existing admin list controls on refresh.
export function useAdminListState<State extends ListState>(key: string, defaults: State) {
  const [state, setState] = React.useState(defaults);
  const [restoredKey, setRestoredKey] = React.useState<string>();
  const [debouncedSearch, setDebouncedSearch] = React.useState(defaults.search);
  const storageKey = `admin-list:${key}`;

  React.useEffect(() => {
    let restored = defaults;
    try {
      const saved = window.sessionStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<State>;
        restored = { ...defaults };
        for (const field of Object.keys(defaults) as (keyof State)[]) {
          const value = parsed[field];
          if (value !== undefined && typeof value === typeof defaults[field]) {
            restored[field] = value;
          }
        }
        if (!Number.isSafeInteger(restored.pageIndex) || restored.pageIndex < 1) {
          restored.pageIndex = 1;
        }
      }
    } catch {
      // The list still works when browser storage is unavailable.
    }
    setState(restored);
    setDebouncedSearch(restored.search);
    setRestoredKey(storageKey);
  }, [defaults, storageKey]);

  const restored = restoredKey === storageKey;
  React.useEffect(() => {
    if (!restored) return;
    try {
      window.sessionStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      // Browser storage is optional.
    }
  }, [restored, state, storageKey]);

  React.useEffect(() => {
    if (!restored || state.search === debouncedSearch) return;
    const timer = setTimeout(() => setDebouncedSearch(state.search), 400);
    return () => clearTimeout(timer);
  }, [restored, state.search, debouncedSearch]);

  function setFilter<Field extends Exclude<keyof State, 'pageIndex'>>(
    field: Field,
    value: State[Field],
  ) {
    setState((current) =>
      current[field] === value ? current : { ...current, [field]: value, pageIndex: 1 },
    );
  }

  function setPageIndex(update: React.SetStateAction<number>) {
    setState((current) => ({
      ...current,
      pageIndex: typeof update === 'function' ? update(current.pageIndex) : update,
    }));
  }

  const hasChanges = (Object.keys(defaults) as (keyof State)[]).some(
    (field) => state[field] !== defaults[field],
  );

  return {
    state,
    /** Anything to clear: a search, a filter, a sort, or a page past the first. */
    hasChanges,
    setFilter,
    setPageIndex,
    resetFilters: () => {
      setState(defaults);
      setDebouncedSearch(defaults.search);
    },
    debouncedSearch,
    ready: restored && state.search === debouncedSearch,
  };
}
