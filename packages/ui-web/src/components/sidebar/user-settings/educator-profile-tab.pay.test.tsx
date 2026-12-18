import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { EducatorProfileFields } from './educator-profile-tab';
import { EducatorProfileTab } from './educator-profile-tab';

const educatorProfile = {
  ids: { id: 'tutor-1', orgId: 'org-1' },
  location: { countryCode: 'LK' },
  headline: null,
  subjects: ['Math'],
  gradesSupported: null,
  featuredVideoIntroUrl: null,
  education: null,
  experienceYears: null,
  certifications: null,
  ageGroupsComfortableWith: null,
  curriculumTags: null,
} as unknown as EducatorProfileFields;

const renderTab = (onSave: ReturnType<typeof vi.fn>, isEducatorOnboarding: boolean) =>
  render(
    <EducatorProfileTab
      educatorProfile={educatorProfile}
      onSave={onSave}
      isEducatorOnboarding={isEducatorOnboarding}
      embedded
    />,
  );

const chooseFirstGrade = () => {
  const grade = screen
    .getAllByRole('button')
    .find((button) => /grade|year|kindergarten/i.test(button.textContent ?? ''));
  fireEvent.click(grade!);
};

describe('EducatorProfileTab pay at sign-up (ADR-026 step 2c)', () => {
  it('asks a new tutor for their pay, defaulting the currency from their country', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderTab(onSave, true);
    expect(screen.getByLabelText('Paid in')).toHaveValue('LKR');
    chooseFirstGrade();
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(
      await screen.findByText(
        /Choose the currency you are paid in and your expected hourly rate/,
      ),
    ).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Expected hourly rate'), {
      target: { value: '2,000' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          payRequest: { currency: 'LKR', hourlyRateMinor: 200000 },
        }),
      ),
    );
  });

  it('does not ask again once the tutor has signed up', () => {
    renderTab(vi.fn(), false);
    expect(screen.queryByLabelText('Paid in')).toBeNull();
  });
});
