import React from 'react';
import { render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import Page from './page';

const mocks = vi.hoisted(() => ({ get: vi.fn(), entry: vi.fn() }));
vi.mock('@iconicedu/web/lib/referrals/referral-entry-state', () => ({
  getReferralEntryState: mocks.entry,
}));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createPublicApiClient: () => ({ get: mocks.get }),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

const show = async (code: string) =>
  render(await Page({ params: Promise.resolve({ code }) }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.entry.mockResolvedValue('guest');
  mocks.get.mockResolvedValue({
    orgSlug: 'test-academy',
    orgName: 'Test Academy',
    tutorName: 'Sam',
    subjects: ['Algebra'],
  });
});

it('shows a new family the tutor and a way to sign up', async () => {
  await show('abcdefghjkmn');
  expect(mocks.get).toHaveBeenCalledWith('/booking/public/tutor-links/ABCDEFGHJKMN');
  expect(
    screen.getByRole('heading', { name: 'Book weekly lessons with Sam.' }),
  ).toBeTruthy();
  expect(screen.getByText('Algebra')).toBeTruthy();
  expect(
    screen.getByRole('button', { name: /Sign up and pick a time/ }).closest('form'),
  ).toHaveAttribute('action', '/t/ABCDEFGHJKMN/continue');
});

it('takes someone signed in straight to Book a class with the tutor', async () => {
  mocks.entry.mockResolvedValue('signed_in');
  await show('ABCDEFGHJKMN');
  expect(screen.getByRole('link', { name: /Pick a time with Sam/ })).toHaveAttribute(
    'href',
    '/test-academy/book?tutor=ABCDEFGHJKMN',
  );
});

it('says when the link no longer works', async () => {
  mocks.get.mockRejectedValue(new Error('gone'));
  await show('ABCDEFGHJKMN');
  expect(screen.getByRole('heading', { name: 'This link isn’t available' })).toBeTruthy();
});

it('is not found for something that is not a tutor link code', async () => {
  await expect(show('short')).rejects.toThrow('NEXT_NOT_FOUND');
});
