import { beforeEach, expect, it, vi } from 'vitest';

import TeachingPage from './page';

const redirect = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ redirect }));

beforeEach(() => redirect.mockClear());

it.each([
  [undefined, 'availability'],
  ['rates', 'rates'],
  ['new-class', 'new-class'],
  ['lessons', 'availability'],
])('sends an older ?tab=%s link to its page', async (tab, page) => {
  await TeachingPage({
    params: Promise.resolve({ orgSlug: 'acme' }),
    searchParams: Promise.resolve({ tab }),
  });
  expect(redirect).toHaveBeenCalledWith(`/acme/teaching/${page}`);
});
