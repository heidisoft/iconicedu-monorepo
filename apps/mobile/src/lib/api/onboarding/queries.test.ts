import {
  saveNameStep,
  saveLocationStep,
  fetchTimezoneLocationHint,
  completeParentRole,
  savePhoneStep,
  saveStudentStep,
  saveEducatorProfileStep,
  saveEducatorAvailabilityStep,
  completeOnboarding,
} from './queries';
import { apiPut, apiGet, apiPost } from '@/lib/api/http-client';

jest.mock('@/lib/api/http-client', () => ({
  apiPut: jest.fn(),
  apiGet: jest.fn(),
  apiPost: jest.fn(),
}));
jest.mock('@/lib/supabase/client', () => ({ supabase: {} }));

it('saves the chosen display name separately from the full name through the API', async () => {
  await saveNameStep('profile-1', ' Jane ', ' Smith ', ' Coach J ');
  expect(apiPut).toHaveBeenCalledWith('/profiles/profile-1', {
    firstName: 'Jane',
    lastName: 'Smith',
    displayName: 'Coach J',
  });
});

it('propagates save failures', async () => {
  jest.mocked(apiPut).mockRejectedValueOnce(new Error('Save failed'));
  await expect(saveNameStep('profile-1', 'Jane', 'Smith', 'Jane S')).rejects.toThrow(
    'Save failed',
  );
});

it('saves location through the API with a string ZIP code', async () => {
  await saveLocationStep('profile-1', ' New York ', ' NY ', ' 00501 ', 'US');
  expect(apiPut).toHaveBeenCalledWith('/profiles/profile-1/location', {
    city: 'New York',
    region: 'NY',
    postalCode: '00501',
    countryCode: 'US',
  });
});

it('requests timezone location details through the authenticated API client', async () => {
  await fetchTimezoneLocationHint('America/New_York');
  expect(apiGet).toHaveBeenCalledWith(
    '/profiles/location-hint?timezone=America%2FNew_York',
  );
});

it('passes an accepted referral to the owning role onboarding API', async () => {
  const referralCode = 'a'.repeat(48);
  await completeParentRole({ referralCode });
  expect(apiPost).toHaveBeenCalledWith('/onboarding/role', {
    role: 'parent',
    referralCode,
  });
});

describe('onboarding steps that used to write tables directly (ADR-038 3c)', () => {
  it('saves the phone number as a contact on the account, or clears it', async () => {
    await savePhoneStep('account-1', 'org-1', ' +15551234567 ');
    expect(apiPut).toHaveBeenCalledWith('/accounts/account-1/contacts', {
      orgId: 'org-1',
      phoneE164: '+15551234567',
    });
    await savePhoneStep('account-1', 'org-1', '   ');
    expect(apiPut).toHaveBeenLastCalledWith('/accounts/account-1/contacts', {
      orgId: 'org-1',
      phoneE164: null,
    });
  });

  it('saves a student’s birth year and grade', async () => {
    await saveStudentStep('profile-1', 'org-1', 2014, 'grade_5');
    expect(apiPut).toHaveBeenCalledWith('/profiles/profile-1/onboarding/student', {
      orgId: 'org-1',
      birthYear: 2014,
      gradeLevel: 'grade_5',
    });
  });

  it('saves the subjects and grades a tutor teaches', async () => {
    await saveEducatorProfileStep('profile-1', 'org-1', ['Math'], ['grade_5']);
    expect(apiPut).toHaveBeenCalledWith('/profiles/profile-1/onboarding/teaching', {
      orgId: 'org-1',
      subjects: ['Math'],
      gradeLevels: ['grade_5'],
    });
  });

  it('saves a tutor’s availability', async () => {
    const availability = { mon: [{ start: '09:00', end: '12:00' }] };
    await saveEducatorAvailabilityStep(
      'profile-1',
      'org-1',
      ['one_on_one'],
      5,
      availability,
    );
    expect(apiPut).toHaveBeenCalledWith('/profiles/profile-1/educator-availability', {
      orgId: 'org-1',
      classTypes: ['one_on_one'],
      weeklyCommitment: 5,
      availability,
    });
  });

  it('marks onboarding complete on the account', async () => {
    await completeOnboarding('account-1');
    expect(apiPost).toHaveBeenCalledWith('/accounts/account-1/onboarding-complete', {});
  });

  it('no longer touches tables from the app', () => {
    const source = require('fs').readFileSync(require.resolve('./queries'), 'utf8');
    expect(source).not.toMatch(/\.from\(/);
  });
});
