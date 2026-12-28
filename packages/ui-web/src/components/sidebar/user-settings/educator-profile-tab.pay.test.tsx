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

const options = {
  ranges: [{ currency: 'LKR', minimumMinor: 100_000, maximumMinor: 250_000 }],
  canAsk: true,
};
const loadPayOptions = async () => options;

const renderTab = (onSave: ReturnType<typeof vi.fn>, isEducatorOnboarding: boolean) =>
  render(
    <EducatorProfileTab
      educatorProfile={educatorProfile}
      onSave={onSave}
      isEducatorOnboarding={isEducatorOnboarding}
      loadPayOptions={loadPayOptions}
      embedded
    />,
  );

const chooseFirstGrade = () => {
  const grade = screen
    .getAllByRole('button')
    .find((button) => /grade|year|kindergarten/i.test(button.textContent ?? ''));
  fireEvent.click(grade!);
};

describe('EducatorProfileTab pay at sign-up (ADR-043 §2)', () => {
  it('asks a new tutor for their pay, defaulting the currency from their country', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderTab(onSave, true);
    expect(screen.getByLabelText('Paid in')).toHaveValue('LKR');
    chooseFirstGrade();
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(
      await screen.findByText(
        /Choose the currency you are paid in and enter your hourly rate/,
      ),
    ).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Hourly rate'), {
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

  it('shows the academy’s range, refuses a rate outside it, and takes one for some grades', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderTab(onSave, true);
    expect(
      await screen.findByText(
        /The academy pays LKR\s1,000\.00 to LKR\s2,500\.00 an hour/,
      ),
    ).toBeInTheDocument();
    chooseFirstGrade();
    const rate = screen.getByLabelText('Hourly rate');
    fireEvent.change(rate, { target: { value: '3000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/Enter a rate in that range/)).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.change(rate, { target: { value: '1500' } });
    fireEvent.click(
      screen.getByRole('button', { name: 'Different rate for a subject or grade' }),
    );
    fireEvent.change(screen.getByLabelText('Grades'), {
      target: { value: 'Middle school' },
    });
    fireEvent.change(screen.getByLabelText('Rate'), { target: { value: '2000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          payRequest: {
            currency: 'LKR',
            hourlyRateMinor: 150_000,
            lines: [
              {
                subject: 'Math',
                gradeIds: ['grade_6', 'grade_7', 'grade_8'],
                hourlyRateMinor: 200_000,
              },
            ],
          },
        }),
      ),
    );
  });

  it('does not ask again once the tutor has signed up', () => {
    renderTab(vi.fn(), false);
    expect(screen.queryByLabelText('Paid in')).toBeNull();
  });
});
