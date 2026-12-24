// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { TutorOptionRuleVM } from '@iconicedu/shared-types';
import { TutorOptionsGrid, type TutorOptionsGridRow } from './tutor-options-grid';

const api = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({ createApiClient: () => api }));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const subjects = [{ id: 'maths', name: 'Maths' }];
const rows: TutorOptionsGridRow[] = [
  { key: 'organization', label: 'Every tutor', scope: 'organization' },
  { key: 'subject:maths', label: 'Maths', scope: 'subject', subjectId: 'maths' },
];
const academyOff: TutorOptionRuleVM = {
  id: 'r1',
  option: 'move_lessons',
  scope: 'organization',
  subjectId: null,
  tutorProfileId: null,
  enabled: false,
  effectiveFrom: '2026-12-24T00:00:00.000Z',
};

beforeEach(() => {
  vi.resetAllMocks();
  api.post.mockResolvedValue({ ruleId: 'new' });
});

const grid = (props: Partial<React.ComponentProps<typeof TutorOptionsGrid>> = {}) =>
  render(
    <TutorOptionsGrid
      orgId="o"
      caption="Tutor options"
      rows={rows}
      subjects={subjects}
      initialRules={[academyOff]}
      canEdit
      {...props}
    />,
  );

it('shows each scope’s own choice, or what it follows', () => {
  grid();
  expect(screen.getByLabelText('Move lessons for Every tutor')).toHaveValue('off');
  const maths = screen.getByLabelText('Move lessons for Maths');
  expect(maths).toHaveValue('');
  expect(maths).toHaveDisplayValue('Off · Academy default');
  expect(screen.getByLabelText('Cancel lessons for Every tutor')).toHaveDisplayValue(
    'On · Standard setting',
  );
});

it('saves a choice at once, and following the wider setting clears it', async () => {
  const user = userEvent.setup();
  grid();
  await user.selectOptions(screen.getByLabelText('Move lessons for Maths'), 'on');
  expect(api.post).toHaveBeenCalledWith('/tutor-options/rules', {
    orgId: 'o',
    option: 'move_lessons',
    scope: 'subject',
    subjectId: 'maths',
    tutorProfileId: null,
    enabled: true,
  });
  await waitFor(() =>
    expect(screen.getByLabelText('Move lessons for Maths')).toHaveValue('on'),
  );
  await user.selectOptions(screen.getByLabelText('Move lessons for Every tutor'), '');
  expect(api.post).toHaveBeenLastCalledWith(
    '/tutor-options/rules',
    expect.objectContaining({ scope: 'organization', enabled: null }),
  );
  // Maths keeps its own choice; the academy now follows the standard setting.
  expect(screen.getByLabelText('Move lessons for Every tutor')).toHaveDisplayValue(
    'On · Standard setting',
  );
});

it('puts the choice back and says why when saving fails', async () => {
  const user = userEvent.setup();
  api.post.mockRejectedValueOnce(
    new Error('Choose what tutors do themselves permission required'),
  );
  grid();
  await user.selectOptions(screen.getByLabelText('Cancel lessons for Maths'), 'off');
  expect(await screen.findByRole('alert')).toHaveTextContent('permission required');
  expect(screen.getByLabelText('Cancel lessons for Maths')).toHaveValue('');
});

it('only shows the values to someone who can’t change them', () => {
  grid({ canEdit: false });
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.getByLabelText('Move lessons for Every tutor')).toHaveTextContent('Off');
  expect(screen.getByLabelText('Move lessons for Maths')).toHaveTextContent(
    'Off · Academy default',
  );
});
