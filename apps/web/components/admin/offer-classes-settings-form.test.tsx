import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import { OfferClassesSettingsForm } from './offer-classes-settings-form';

it('saves whether staff approve new class offers first', async () => {
  const save = vi.fn().mockResolvedValue({});
  render(
    <OfferClassesSettingsForm
      orgId="org-1"
      initial={{ staffApproval: false }}
      canEdit
      save={save}
    />,
  );
  await userEvent.click(
    screen.getByLabelText('Staff approve each new class offer first'),
  );
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(save).toHaveBeenCalledWith({ staffApproval: true });
  expect(await screen.findByText('Saved.')).toBeTruthy();
});

it('shows the setting without a Save button to people who may not change it', () => {
  render(
    <OfferClassesSettingsForm
      orgId="org-1"
      initial={{ staffApproval: true }}
      canEdit={false}
    />,
  );
  expect(
    (
      screen.getByLabelText(
        'Staff approve each new class offer first',
      ) as HTMLInputElement
    ).checked,
  ).toBe(true);
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
});

it('waits for a change, and discards one back to what is saved (ADR-040 §9)', async () => {
  const save = vi.fn().mockResolvedValue({});
  render(
    <OfferClassesSettingsForm
      orgId="org-1"
      initial={{ staffApproval: false }}
      canEdit
      save={save}
    />,
  );
  const box = screen.getByLabelText(
    'Staff approve each new class offer first',
  ) as HTMLInputElement;
  expect(screen.getByText('No unsaved changes.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
  await userEvent.click(box);
  expect(screen.getByText('You have unsaved changes.')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
  expect(box.checked).toBe(false);
  expect(save).not.toHaveBeenCalled();
});
