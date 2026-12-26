import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EDUCATOR_PRIYA_PROFILE,
  STAFF_SUPPORT_PROFILE,
} from '@iconicedu/web/lib/data/profiles';

import {
  UserEditForm,
  getRoleTabs,
  type UserEditInitialData,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/[accountId]/user-edit-form';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

const { apiPut, ApiHttpError } = vi.hoisted(() => {
  class ApiHttpError extends Error {
    constructor(
      public readonly status: number,
      message: string,
      public readonly body?: unknown,
    ) {
      super(message);
    }
  }
  return { apiPut: vi.fn(), ApiHttpError };
});
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  ApiHttpError,
  createApiClient: () => ({ put: apiPut }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));
vi.mock(
  '@iconicedu/web/app/(app)/[orgSlug]/admin/users/[accountId]/tutor-rates-admin-panel',
  () => ({
    TutorRatesAdminPanel: ({ tutorProfileId }: { tutorProfileId: string }) => (
      <p>Rates for {tutorProfileId}</p>
    ),
  }),
);

const staffProfile =
  STAFF_SUPPORT_PROFILE.kind === 'staff' ? STAFF_SUPPORT_PROFILE : undefined;

const initialData: UserEditInitialData = {
  accountId: 'account-1',
  profileId: 'profile-1',
  orgId: 'org-1',
  kind: 'educator',
  email: 'tutor@example.com',
  displayName: 'Alex Tutor',
  firstName: 'Alex',
  lastName: 'Tutor',
  bio: 'Tutor bio',
  primaryRole: 'educator',
  roleStatus: 'active',
  timezone: 'America/New_York',
  countryName: 'United States',
  phoneE164: '+14155550123',
  whatsappE164: '',
  locale: 'en-US',
  languagesSpoken: ['en'],
  themeKey: '',
  preferredCurrency: '',
  preferredContactChannels: ['email'],
  city: 'Boston',
  region: 'Massachusetts',
  postalCode: '02108',
  birthYear: null,
  schoolName: '',
  schoolYear: '',
  interests: [],
  strengths: [],
  learningPreferences: [],
  confidenceLevel: '',
  familyMembers: [],
};

describe('UserEditForm', () => {
  const openTab = (name: string) =>
    fireEvent.mouseDown(screen.getByRole('tab', { name }), { button: 0, ctrlKey: false });

  it('includes the tutor self-service profile and availability editors', () => {
    const tutor = EDUCATOR_PRIYA_PROFILE;
    if (tutor.kind !== 'educator') throw new Error('Expected educator fixture');
    render(
      <UserEditForm orgSlug="i" initialData={{ ...initialData, tutorProfile: tutor }} />,
    );
    openTab('Tutor profile');
    expect(screen.getByRole('heading', { name: 'Tutor profile' })).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Educator profile' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('Teaching focus, credentials, and specialties.'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Teaching overview' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Headline')).toBeVisible();
    expect(screen.getByLabelText('Education')).toBeVisible();
    // Same save bar as the other sections: one Save, disabled until something changes.
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    const headline = screen.getByLabelText('Headline');
    const savedHeadline = (headline as HTMLInputElement).value;
    fireEvent.change(headline, { target: { value: 'New headline' } });
    expect(screen.getByText('Unsaved changes')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.getByLabelText('Headline')).toHaveValue(savedHeadline);
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    openTab('Availability');
    expect(
      screen.getByRole('heading', { name: 'Teaching availability' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Class types and weekly hours' }),
    ).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Weekly schedule' })).toBeVisible();
    expect(screen.getAllByRole('button', { name: 'Save changes' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  });

  it('adds a Rates tab for a tutor once tutoring booking is on', () => {
    const tutor = EDUCATOR_PRIYA_PROFILE;
    if (tutor.kind !== 'educator') throw new Error('Expected educator fixture');
    const { unmount } = render(
      <UserEditForm orgSlug="i" initialData={{ ...initialData, tutorProfile: tutor }} />,
    );
    expect(screen.queryByRole('tab', { name: 'Rates' })).not.toBeInTheDocument();
    unmount();

    render(
      <UserEditForm
        orgSlug="i"
        initialData={{ ...initialData, tutorProfile: tutor }}
        tutorRatesEnabled
      />,
    );
    openTab('Rates');
    expect(screen.getByRole('heading', { name: 'Rates' })).toBeInTheDocument();
    expect(screen.getByText('Rates for profile-1')).toBeVisible();
  });

  it('shows the student school and learning details', () => {
    render(
      <UserEditForm
        orgSlug="i"
        initialData={{
          ...initialData,
          kind: 'child',
          schoolName: 'Example School',
          schoolYear: '2025–2026',
          familyMembers: [
            {
              accountId: 'guardian-1',
              profileId: 'guardian-profile-1',
              displayName: 'Example Guardian',
              email: 'guardian@example.com',
              relation: 'guardian',
            },
          ],
          motivationStyles: ['Goal-oriented'],
          communicationStyles: ['Direct'],
        }}
      />,
    );
    openTab('School');
    expect(screen.getByRole('heading', { name: 'School and grade' })).toBeInTheDocument();
    expect(screen.getByLabelText('School name')).toHaveValue('Example School');
    expect(screen.getByLabelText('Academic year')).toHaveValue('2025–2026');
    expect(screen.getByRole('combobox', { name: 'Grade level' })).toBeInTheDocument();
    expect(
      screen.queryByRole('combobox', { name: 'Confidence level' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Example Guardian')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('School name'), {
      target: { value: 'Draft School' },
    });
    openTab('Learning');
    expect(
      screen.getByRole('combobox', { name: 'Confidence level' }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('School name')).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Goal-oriented' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Direct' })).toBeChecked();
    openTab('School');
    expect(screen.getByLabelText('School name')).toHaveValue('Draft School');
    expect(screen.getByRole('combobox', { name: 'Birth year' })).toBeInTheDocument();
    openTab('Family');
    const guardianLink = screen.getByRole('link', { name: /Example Guardian/ });
    expect(guardianLink).toHaveAttribute('href', '/i/admin/users/guardian-1');
    expect(guardianLink).toHaveTextContent('guardian@example.com');
  });

  it.each([
    { familyMembers: [], message: 'No linked children.' },
    {
      familyMembers: null,
      message: 'Family links could not be loaded. Refresh the page to try again.',
    },
  ])('explains an empty or unavailable family list', ({ familyMembers, message }) => {
    render(
      <UserEditForm
        orgSlug="i"
        initialData={{ ...initialData, kind: 'guardian', familyMembers }}
        initialTab="family"
      />,
    );
    expect(screen.getByText(message)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Manage family links' })).toBeVisible();
  });

  it('groups and displays common fields', () => {
    render(<UserEditForm orgSlug="i" initialData={initialData} />);

    expect(
      screen.getByRole('tab', { name: 'Account', selected: true }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Phone')).toHaveValue('+14155550123');
    expect(screen.getByLabelText('WhatsApp')).toHaveValue('');
    openTab('Preferences');
    expect(screen.getByRole('combobox', { name: 'Timezone' })).toHaveTextContent(
      'America/New_York',
    );
    expect(screen.getByRole('combobox', { name: 'Locale' })).toHaveTextContent(
      'English (United States)',
    );
    expect(screen.getByRole('checkbox', { name: 'English' })).toBeChecked();
    expect(screen.getByRole('combobox', { name: 'Accent colour' })).toHaveTextContent(
      'Default',
    );
    openTab('Location');
    expect(screen.getByRole('combobox', { name: 'Country' })).toHaveTextContent(
      'United States',
    );
    // US states come from a list, so region is a dropdown here.
    expect(screen.getByRole('combobox', { name: 'State / region' })).toHaveTextContent(
      'Massachusetts',
    );
    expect(screen.getByLabelText('City')).toHaveValue('Boston');
    expect(screen.getByLabelText('Postal code')).toHaveValue('02108');
    openTab('Profile');
    expect(screen.getByLabelText('Bio')).toHaveValue('Tutor bio');
  });

  it.each([
    { kind: 'guardian', tabs: ['Family'], field: 'Linked children' },
    { kind: 'staff', tabs: ['Staff profile'], field: 'Staff profile' },
    { kind: 'child', tabs: ['School', 'Learning', 'Family'], field: 'School and grade' },
    { kind: 'system', tabs: [], field: null },
    { kind: null, tabs: [], field: null },
  ])('uses the same shared tabs for profile kind $kind', ({ kind, tabs, field }) => {
    render(
      <UserEditForm orgSlug="i" initialData={{ ...initialData, kind, staffProfile }} />,
    );
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Account',
      'Profile',
      'Preferences',
      'Location',
      ...tabs,
    ]);
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeVisible();
    if (field) {
      openTab(tabs[0]);
      expect(screen.getByRole('heading', { name: field })).toBeVisible();
    }
  });

  it('shows the staff profile with working hours and saves it through the API', async () => {
    apiPut.mockReset().mockResolvedValue({ success: true });
    render(
      <UserEditForm
        orgSlug="i"
        initialData={{ ...initialData, kind: 'staff', staffProfile }}
        initialTab="staff"
      />,
    );
    expect(screen.getByRole('heading', { name: 'Weekly working hours' })).toBeVisible();
    expect(screen.getAllByRole('button', { name: 'Save changes' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Department'), {
      target: { value: 'Operations' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(apiPut).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText('All changes saved')).toBeVisible());
    const [path, body] = apiPut.mock.calls[0];
    expect(path).toBe('/admin/users/org-1/profiles/profile-1/details');
    expect(body).toMatchObject({ kind: 'staff', department: 'Operations' });
    expect(body).toHaveProperty('weeklyAvailability');
  });

  it('adds a History tab, for any person, when given one (ADR-031)', () => {
    const { unmount } = render(<UserEditForm orgSlug="i" initialData={initialData} />);
    expect(screen.queryByRole('tab', { name: 'History' })).not.toBeInTheDocument();
    unmount();

    render(
      <UserEditForm
        orgSlug="i"
        initialData={initialData}
        initialTab="history"
        historyPanel={<p>Made Pat Staff</p>}
      />,
    );
    expect(
      screen.getByRole('tab', { name: 'History', selected: true }),
    ).toBeInTheDocument();
    expect(screen.getByText('Made Pat Staff')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Save changes' }),
    ).not.toBeInTheDocument();
  });

  it('adds a Teams tab for staff in place of Access, only when given one (ADR-040 §5)', () => {
    const staff = { ...initialData, kind: 'staff' as const };
    const { unmount } = render(<UserEditForm orgSlug="i" initialData={staff} />);
    expect(screen.queryByRole('tab', { name: 'Teams' })).not.toBeInTheDocument();
    unmount();

    render(
      <UserEditForm
        orgSlug="i"
        initialData={staff}
        initialTab="teams"
        teamsPanel={<p>North pod</p>}
      />,
    );
    expect(
      screen.getByRole('tab', { name: 'Teams', selected: true }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Access' })).not.toBeInTheDocument();
    expect(screen.getByText('North pod')).toBeInTheDocument();
  });

  it('hides the staff tab when the staff profile has not been created', () => {
    render(<UserEditForm orgSlug="i" initialData={{ ...initialData, kind: 'staff' }} />);
    expect(screen.queryByRole('tab', { name: 'Staff profile' })).not.toBeInTheDocument();
  });

  describe('unsaved changes', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('marks edited tabs, enables saving and discards back to saved values', () => {
      render(<UserEditForm orgSlug="i" initialData={initialData} />);
      const save = screen.getByRole('button', { name: 'Save changes' });
      expect(save).toBeDisabled();
      expect(screen.getByText('All changes saved')).toBeInTheDocument();

      openTab('Profile');
      fireEvent.change(screen.getByLabelText('First name'), {
        target: { value: 'Alexandra' },
      });
      expect(screen.getByText('Unsaved changes in Profile')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled();

      fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
      expect(screen.getByLabelText('First name')).toHaveValue('Alex');
      expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    });

    it('saves student details through the API and skips the account endpoint', async () => {
      apiPut.mockReset().mockResolvedValue({ success: true });
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      render(
        <UserEditForm orgSlug="i" initialData={{ ...initialData, kind: 'child' }} />,
      );
      openTab('School');
      fireEvent.change(screen.getByLabelText('School name'), {
        target: { value: 'New School' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

      await waitFor(() =>
        expect(screen.getByText('All changes saved')).toBeInTheDocument(),
      );
      expect(fetchMock).not.toHaveBeenCalled();
      expect(apiPut).toHaveBeenCalledTimes(1);
      const [path, body] = apiPut.mock.calls[0];
      expect(path).toBe('/admin/users/org-1/profiles/profile-1/details');
      expect(body).toMatchObject({ kind: 'child', schoolName: 'New School' });
    });

    it('saves notification channels through the admin settings API only', async () => {
      apiPut.mockReset().mockResolvedValue({ success: true });
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      render(<UserEditForm orgSlug="i" initialData={initialData} />);

      fireEvent.click(screen.getByRole('checkbox', { name: 'By WhatsApp' }));
      fireEvent.click(screen.getByRole('checkbox', { name: 'By email' }));
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

      await waitFor(() =>
        expect(screen.getByText('All changes saved')).toBeInTheDocument(),
      );
      expect(fetchMock).not.toHaveBeenCalled();
      expect(apiPut).toHaveBeenCalledWith(
        '/admin/users/org-1/accounts/account-1/settings',
        {
          preferredContactChannels: ['whatsapp'],
        },
      );
    });

    it('shows a parent’s preferred currency on the Preferences tab', () => {
      render(
        <UserEditForm
          orgSlug="i"
          initialData={{ ...initialData, kind: 'guardian', preferredCurrency: 'AUD' }}
          initialTab="preferences"
        />,
      );
      expect(screen.getByLabelText('Preferred currency')).toHaveTextContent('AUD');
    });

    it('shows no currency setting for a tutor, whose pay has its own currency', () => {
      render(
        <UserEditForm orgSlug="i" initialData={initialData} initialTab="preferences" />,
      );
      expect(screen.queryByLabelText('Preferred currency')).toBeNull();
    });

    it('sends preference and address changes to the account endpoint only', async () => {
      apiPut.mockReset().mockResolvedValue({ success: true });
      render(
        <UserEditForm orgSlug="i" initialData={initialData} initialTab="location" />,
      );
      fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Cambridge' } });
      openTab('Preferences');
      fireEvent.click(screen.getByRole('checkbox', { name: 'Spanish' }));
      expect(
        screen.getByText('Unsaved changes in Preferences, Location'),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

      await waitFor(() =>
        expect(screen.getByText('All changes saved')).toBeInTheDocument(),
      );
      expect(apiPut).toHaveBeenCalledTimes(1);
      const [path, body] = apiPut.mock.calls[0];
      expect(path).toBe('/admin/users/org-1/accounts/account-1');
      expect(body).toMatchObject({
        city: 'Cambridge',
        languagesSpoken: ['en', 'es'],
        phoneE164: '+14155550123',
      });
    });

    it('highlights a phone number that is not in international format', () => {
      apiPut.mockReset();
      render(<UserEditForm orgSlug="i" initialData={initialData} />);
      fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '555-0123' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      expect(apiPut).not.toHaveBeenCalled();
      const phone = screen.getByLabelText('Phone');
      expect(phone).toHaveAttribute('aria-invalid', 'true');
      expect(phone).toHaveAccessibleDescription(
        'Use international format, e.g. +14155550123.',
      );
      // Editing the field clears its error.
      fireEvent.change(phone, { target: { value: '+14155550124' } });
      expect(phone).not.toHaveAttribute('aria-invalid');
    });

    it('saves a student who has no email', async () => {
      apiPut.mockReset().mockResolvedValue({ success: true });
      render(
        <UserEditForm
          orgSlug="i"
          initialData={{ ...initialData, kind: 'child', email: '' }}
        />,
      );
      expect(screen.getByText('Email')).not.toHaveAttribute('data-required');
      openTab('Profile');
      fireEvent.change(screen.getByLabelText('Display name'), {
        target: { value: 'Nimal P' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

      await waitFor(() =>
        expect(screen.getByText('All changes saved')).toBeInTheDocument(),
      );
      expect(apiPut).toHaveBeenCalledWith(
        '/admin/users/org-1/accounts/account-1',
        expect.objectContaining({ email: null, displayName: 'Nimal P' }),
      );
    });

    it('highlights a missing email for someone who signs in', () => {
      apiPut.mockReset();
      render(<UserEditForm orgSlug="i" initialData={initialData} />);
      fireEvent.change(screen.getByLabelText('Email'), { target: { value: '' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      expect(apiPut).not.toHaveBeenCalled();
      expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByRole('alert')).toHaveTextContent('Enter an email address.');
    });

    it('shows an email the API refuses on the email field', async () => {
      apiPut.mockReset().mockRejectedValue(
        new ApiHttpError(409, 'Another account already uses this email.', {
          message: 'Another account already uses this email.',
          field: 'email',
        }),
      );
      render(<UserEditForm orgSlug="i" initialData={initialData} />);
      fireEvent.change(screen.getByLabelText('Email'), {
        target: { value: 'taken@example.com' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

      await waitFor(() =>
        expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true'),
      );
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Another account already uses this email.',
      );
    });
  });

  it('keeps region as free text for a country with no listed states', () => {
    render(
      <UserEditForm
        orgSlug="i"
        initialData={{
          ...initialData,
          countryName: '',
          countryCode: '',
          region: 'Somewhere',
        }}
        initialTab="location"
      />,
    );
    expect(screen.getByLabelText('State / region')).toHaveValue('Somewhere');
  });

  it('shows each accent colour as its own theme swatch', () => {
    render(
      <UserEditForm
        orgSlug="i"
        initialData={{ ...initialData, themeKey: 'pink' }}
        initialTab="preferences"
      />,
    );
    const trigger = screen.getByRole('combobox', { name: 'Accent colour' });
    expect(trigger).toHaveTextContent('Pink');
    expect(trigger.querySelector('.theme-swatch.theme-pink')).not.toBeNull();
  });

  it('opens the tab named in the URL and ignores tabs the role does not have', () => {
    const { unmount } = render(
      <UserEditForm orgSlug="i" initialData={initialData} initialTab="location" />,
    );
    expect(
      screen.getByRole('tab', { name: 'Location', selected: true }),
    ).toBeInTheDocument();
    unmount();
    render(<UserEditForm orgSlug="i" initialData={initialData} initialTab="school" />);
    expect(
      screen.getByRole('tab', { name: 'Account', selected: true }),
    ).toBeInTheDocument();
  });
});

describe('a tutor’s tabs (ADR-040 §4)', () => {
  it('are profile, availability, rates and self-service: no Lessons or Earnings', () => {
    expect(
      getRoleTabs('educator', {
        hasTutorProfile: true,
        hasTutorRates: true,
        hasSelfService: true,
      }).map((tab) => tab.id),
    ).toEqual(['tutor', 'availability', 'rates', 'self-service']);
  });
});
