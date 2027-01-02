import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { EXTRA_LESSONS_DEFAULTS } from '@iconicedu/shared-types';

import { ExtraLessonsSettingsForm } from './extra-lessons-settings-form';

it('saves the academy’s settings, and refuses a limit out of range', async () => {
  const save = vi.fn().mockResolvedValue({ ruleId: 'r-1' });
  render(
    <ExtraLessonsSettingsForm
      orgId="org-1"
      initial={EXTRA_LESSONS_DEFAULTS}
      canEdit
      save={save}
    />,
  );
  const limit = screen.getByLabelText('Extra lessons a week, per learner');
  await userEvent.clear(limit);
  await userEvent.type(limit, '50');
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(save).not.toHaveBeenCalled();

  await userEvent.clear(limit);
  await userEvent.type(limit, '3');
  await userEvent.click(screen.getByLabelText('Staff approve each proposal first'));
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      ...EXTRA_LESSONS_DEFAULTS,
      weeklyLimit: 3,
      staffApproval: true,
    }),
  );
  expect(await screen.findByText('Saved.')).toBeInTheDocument();
});

it('shows the settings without a save button to those who may not change them', () => {
  render(
    <ExtraLessonsSettingsForm
      orgId="org-1"
      initial={EXTRA_LESSONS_DEFAULTS}
      canEdit={false}
    />,
  );
  expect(screen.getByLabelText('Extra lessons a week, per learner')).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
});
