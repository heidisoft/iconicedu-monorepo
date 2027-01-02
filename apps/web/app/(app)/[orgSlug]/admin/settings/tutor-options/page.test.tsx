import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import Page from './page';

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));
vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(async () => ({})),
}));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({ createApiClient: vi.fn() }));
vi.mock('@iconicedu/web/lib/org/builders/org.builder', () => ({
  buildOrgBySlug: vi.fn(async () => ({ id: 'org-1' })),
}));
vi.mock('@iconicedu/web/lib/api/tutor-options', () => ({
  tutorOptionsApi: {
    org: vi.fn(async () => ({
      subjects: [],
      rules: [],
      canEdit: true,
      extraLessons: {},
      offerClasses: {},
    })),
  },
}));
vi.mock('@iconicedu/web/components/admin/admin-area-menu', () => ({
  AdminAreaMenu: () => null,
}));
vi.mock('@iconicedu/web/components/admin/admin-page-layout', () => ({
  AdminPageShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  AdminPageHeading: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
vi.mock('@iconicedu/web/components/admin/tutor-options-grid', () => ({
  TutorOptionsGrid: () => <div data-testid="grid" />,
}));
vi.mock('@iconicedu/web/components/admin/extra-lessons-settings-form', () => ({
  ExtraLessonsSettingsForm: () => <div data-testid="extra-lessons" />,
}));
vi.mock('@iconicedu/web/components/admin/offer-classes-settings-form', () => ({
  OfferClassesSettingsForm: () => <div data-testid="offer-classes" />,
}));

it('lays tutor options out as a heading and a card per group (ADR-040 §9)', async () => {
  render(await Page({ params: Promise.resolve({ orgSlug: 'acme' }) }));
  expect(screen.getByRole('heading', { level: 1, name: 'Tutor options' })).toBeTruthy();
  const card = (name: string, testId: string) => {
    const region = screen.getByRole('region', { name });
    expect(region.contains(screen.getByTestId(testId))).toBe(true);
  };
  card('What tutors may do', 'grid');
  card('Extra lessons tutors propose', 'extra-lessons');
  card('New classes tutors offer', 'offer-classes');
});
