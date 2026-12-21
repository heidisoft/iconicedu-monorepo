import React from 'react';
import { render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { CommunityPageVM } from '@iconicedu/shared-types';
import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import {
  getCommunityPage,
  listCommunityPages,
} from '@iconicedu/web/lib/community/community-pages';
import sitemap from '@iconicedu/web/app/sitemap';
import CommunityAnswerPage, { generateMetadata } from './page';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', async (original) => ({
  ...(await original<object>()),
  createPublicApiClient: () => ({ get }),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));

const page: CommunityPageVM = {
  slug: 'how-much-1a2b3c4d',
  title: 'How much practice is enough?',
  orgName: 'Test Academy',
  orgSlug: 'test',
  publishedAt: '2026-12-20T10:00:00Z',
  items: [
    { authorName: 'Pat', authorKind: 'guardian', body: 'How much maths each day?' },
    { authorName: 'Tam', authorKind: 'educator', body: 'Twenty minutes.' },
  ],
};
const props = { params: Promise.resolve({ slug: page.slug }) };

beforeEach(() => {
  get.mockReset();
});

it('shows the question, answers and a way to join, to anyone', async () => {
  get.mockResolvedValue(page);
  render(await CommunityAnswerPage(props));
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(page.title);
  expect(screen.getByText('Pat · Parent')).toBeInTheDocument();
  expect(screen.getByText('Tam · Tutor')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Join Test Academy' })).toHaveAttribute(
    'href',
    '/test/get-started',
  );
  // Never from a cache: a withdrawn yes has to count at once.
  expect(get).toHaveBeenCalledWith(`/community-pages/${page.slug}`, undefined, {
    cache: 'no-store',
  });
  expect((await generateMetadata(props)).description).toBe('How much maths each day?');
});

it('is not found once it is no longer public, but an outage is not a 404', async () => {
  get.mockRejectedValue(new ApiHttpError(404, 'Page not found'));
  await expect(CommunityAnswerPage(props)).rejects.toThrow('NOT_FOUND');
  get.mockRejectedValue(new ApiHttpError(500, 'Down'));
  await expect(getCommunityPage('x')).rejects.toThrow('Down');
});

it('is in the sitemap while public, which works without the API', async () => {
  get.mockResolvedValue([{ slug: page.slug, publishedAt: page.publishedAt }]);
  const urls = (await sitemap()).map(({ url }) => url);
  expect(urls.some((url) => url.endsWith(`/community/${page.slug}`))).toBe(true);
  get.mockRejectedValue(new Error('Down'));
  await expect(listCommunityPages()).resolves.toEqual([]);
});
