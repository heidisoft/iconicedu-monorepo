import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { LearningSpaceForm } from './learning-space-form';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useParams: () => ({ orgSlug: 'acme' }),
  usePathname: () => '/acme/admin/classrooms/room-a',
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));
vi.mock('@iconicedu/web/components/admin/classroom-meeting-feature-settings', () => ({
  ClassroomMeetingFeatureSettings: () => null,
}));

describe('LearningSpaceForm billing tab', () => {
  it('offers Billing when editing, outside the classroom form and its Save', async () => {
    render(
      <LearningSpaceForm
        orgSlug="acme"
        mode="edit"
        billingPanel={<p>Billing panel</p>}
      />,
    );

    await userEvent.click(screen.getByRole('tab', { name: /Billing/ }));
    const panel = screen.getByText('Billing panel');
    expect(panel).toBeVisible();
    // Its own forms cannot sit inside the classroom form.
    expect(panel.closest('form')).toBeNull();
    // The classroom form, with its Save, is hidden while Billing is open.
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Save changes', hidden: true }),
    ).not.toBeVisible();
  });

  it('offers Dedicated staff the same way, before Billing', async () => {
    render(
      <LearningSpaceForm
        orgSlug="acme"
        mode="edit"
        billingPanel={<p>Billing panel</p>}
        staffPanel={<p>Staff panel</p>}
      />,
    );
    expect(
      screen
        .getAllByRole('tab')
        .slice(-2)
        .map((tab) => tab.textContent),
    ).toEqual(['Dedicated staff', 'Billing']);
    await userEvent.click(screen.getByRole('tab', { name: 'Dedicated staff' }));
    expect(screen.getByText('Staff panel').closest('form')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });

  it('has no Billing tab when creating a classroom', () => {
    render(
      <LearningSpaceForm
        orgSlug="acme"
        mode="create"
        billingPanel={<p>Billing panel</p>}
      />,
    );
    expect(screen.queryByRole('tab', { name: /Billing/ })).not.toBeInTheDocument();
  });
});
