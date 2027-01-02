// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { TutorOptionRuleVM } from '@iconicedu/shared-types';
import { TutorOptionCards } from './tutor-option-cards';

const api = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({ createApiClient: () => api }));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const subjects = [{ id: 'maths', name: 'Maths' }];
const rule = (overrides: Partial<TutorOptionRuleVM>): TutorOptionRuleVM => ({
  id: 'r',
  option: 'move_lessons',
  scope: 'organization',
  subjectId: null,
  tutorProfileId: null,
  enabled: false,
  effectiveFrom: '2026-12-24T00:00:00.000Z',
  ...overrides,
});

beforeEach(() => {
  vi.resetAllMocks();
  api.post.mockResolvedValue({ ruleId: 'new' });
});

const cards = (props: Partial<React.ComponentProps<typeof TutorOptionCards>> = {}) =>
  render(
    <TutorOptionCards
      orgId="o"
      tutorProfileId="tutor-1"
      subjects={subjects}
      initialRules={[
        rule({ id: 'academy' }),
        rule({
          id: 'tutor',
          option: 'extra_lessons',
          scope: 'tutor',
          tutorProfileId: 'tutor-1',
          enabled: true,
        }),
      ]}
      canEdit
      {...props}
    />,
  );

it('gives each option its own card, by subject only where the option is', () => {
  cards();
  const move = within(screen.getByRole('region', { name: 'Move lessons' }));
  expect(move.getByText('All their subjects')).toBeInTheDocument();
  expect(move.getByText('Maths')).toBeInTheDocument();
  // Inviting families is about the tutor, not a subject.
  const invite = within(screen.getByRole('region', { name: 'Invite families' }));
  expect(invite.getByText('All their subjects')).toBeInTheDocument();
  expect(invite.queryByText('Maths')).toBeNull();
});

it('shows what applies now and where it comes from', () => {
  cards();
  const move = within(screen.getByRole('region', { name: 'Move lessons' }));
  expect(
    move.getByLabelText('Move lessons for All their subjects: Off'),
  ).toBeInTheDocument();
  expect(move.getAllByText('Academy default')).toHaveLength(2);
  expect(move.getByLabelText('Move lessons for All their subjects')).toHaveDisplayValue(
    'Same as the academy (Off)',
  );

  const extra = within(screen.getByRole('region', { name: 'Propose extra lessons' }));
  // Both rows follow the tutor's own choice.
  expect(extra.getAllByText('Set for this tutor')).toHaveLength(2);
  expect(
    extra.getByLabelText('Propose extra lessons for All their subjects'),
  ).toHaveValue('on');
  // Maths follows the tutor's own choice.
  expect(extra.getByLabelText('Propose extra lessons for Maths')).toHaveDisplayValue(
    'Same as all their subjects (On)',
  );
});

it('saves a choice for the tutor in one subject at once', async () => {
  const user = userEvent.setup();
  cards();
  await user.selectOptions(screen.getByLabelText('Move lessons for Maths'), 'on');
  expect(api.post).toHaveBeenCalledWith('/tutor-options/rules', {
    orgId: 'o',
    option: 'move_lessons',
    scope: 'tutor_subject',
    subjectId: 'maths',
    tutorProfileId: 'tutor-1',
    enabled: true,
  });
  await waitFor(() =>
    expect(screen.getByLabelText('Move lessons for Maths: On')).toBeInTheDocument(),
  );
});

it('shows the choices without selects for a reader who may not change them', () => {
  cards({ canEdit: false });
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.getByLabelText('Move lessons for Maths: Off')).toBeInTheDocument();
});

it('puts extra content in its option’s card', () => {
  cards({ extra: { invite_families: <p>Invitation link here</p> } });
  expect(
    within(screen.getByRole('region', { name: 'Invite families' })).getByText(
      'Invitation link here',
    ),
  ).toBeInTheDocument();
});
