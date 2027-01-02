import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  ORG_ADD_ON_DETAILS,
  ORG_ADD_ON_KEYS,
  ORG_ADD_ON_OPTIONS,
  type OrgAddOnKey,
  type OrgAddOnsVM,
} from '@iconicedu/shared-types';

import { AddOnsDashboard } from './add-ons-dashboard';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

function view(canManage: boolean, on: OrgAddOnKey[] = []): OrgAddOnsVM {
  return {
    canManage,
    addOns: ORG_ADD_ON_KEYS.map((key) => ({
      key,
      ...ORG_ADD_ON_DETAILS[key],
      enabled: on.includes(key),
      changedAt: null,
      ...(ORG_ADD_ON_OPTIONS[key]
        ? { options: ORG_ADD_ON_OPTIONS[key].map((o) => ({ ...o, enabled: true })) }
        : {}),
    })),
  };
}

describe('AddOnsDashboard', () => {
  it('shows each add-on and lets an owner switch one on', async () => {
    const save = vi.fn(async (addOn: OrgAddOnKey) => view(true, [addOn]));
    render(<AddOnsDashboard orgId="org-1" initial={view(true)} save={save} />);

    const gifts = screen.getByRole('switch', { name: 'Tutor gifts' });
    expect(gifts).not.toBeChecked();
    expect(screen.getAllByRole('switch')).toHaveLength(ORG_ADD_ON_KEYS.length);

    await userEvent.click(gifts);
    expect(save).toHaveBeenCalledWith('tutor_gifts', { enabled: true });
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: 'Tutor gifts' })).toBeChecked(),
    );
    expect(screen.getByText('Tutor gifts switched on.')).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
  });

  it('shows others what is on without letting them switch it', () => {
    render(<AddOnsDashboard orgId="org-1" initial={view(false, ['assessments'])} />);
    expect(screen.getByRole('note')).toHaveTextContent('Only an owner');
    expect(screen.getByRole('switch', { name: 'Assessments' })).toBeChecked();
    screen.getAllByRole('switch').forEach((control) => expect(control).toBeDisabled());
  });

  it('switches lesson changes for families and tutors apart (ADR-042)', async () => {
    const on = view(true, ['lesson_self_service']);
    const save = vi.fn(async () => on);
    render(<AddOnsDashboard orgId="org-1" initial={on} save={save} />);
    await userEvent.click(
      screen.getByRole('switch', { name: 'Self-service lesson changes: Families' }),
    );
    expect(save).toHaveBeenCalledWith('lesson_self_service', {
      enabled: true,
      options: { families: false },
    });
    expect(
      await screen.findByText('Self-service lesson changes: Families switched off.'),
    ).toBeInTheDocument();
  });

  it('says when a change could not be saved', async () => {
    const save = vi.fn(async () => {
      throw new Error('Only an owner can switch add-ons');
    });
    render(<AddOnsDashboard orgId="org-1" initial={view(true)} save={save} />);
    await userEvent.click(screen.getByRole('switch', { name: 'Assessments' }));
    expect(
      await screen.findByText('Only an owner can switch add-ons'),
    ).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Assessments' })).not.toBeChecked();
  });
});
