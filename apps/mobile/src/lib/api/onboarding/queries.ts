import { apiGet, apiPost, apiPut } from '@/lib/api/http-client';
import type {
  ChildProfileVM,
  ClassRequestPayload,
  LocationSuggestion,
  ParentReferralInput,
  ParentReferralSignupResult,
} from '@iconicedu/shared-types';
import type { DayAvailability, OnboardingStatus } from '@/lib/api/types';

export function fetchOnboardingStatus(): Promise<OnboardingStatus> {
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(
      () =>
        reject(
          new Error(
            'Account lookup timed out. Please check your connection and try again.',
          ),
        ),
      12_000,
    ),
  );
  return Promise.race([doFetchOnboardingStatus(), timeout]);
}

async function doFetchOnboardingStatus(): Promise<OnboardingStatus> {
  return apiGet<OnboardingStatus>('/onboarding/status');
}

export async function completeParentRole(
  referral?: ParentReferralInput,
): Promise<ParentReferralSignupResult> {
  return apiPost<ParentReferralSignupResult>('/onboarding/role', {
    role: 'parent',
    ...referral,
  });
}

export async function createChildProfile(input: {
  orgId: string;
  displayName: string;
  firstName: string;
  lastName: string;
  gradeLevel: string;
  birthYear: number;
  email?: string;
  themeKey?: string;
  locale?: string;
  timezone?: string | null;
  city?: string | null;
  region?: string | null;
  countryCode?: string | null;
  postalCode?: string | null;
}): Promise<ChildProfileVM> {
  return apiPost<ChildProfileVM>('/profiles/children', input);
}

export async function submitClassRequest(input: ClassRequestPayload) {
  return apiPost<{ success: boolean; channelId: string }>(
    '/onboarding/class-request',
    input,
  );
}

export async function saveNameStep(
  profileId: string,
  firstName: string,
  lastName: string,
  displayName: string,
) {
  await apiPut(`/profiles/${profileId}`, {
    firstName: firstName.trim(),
    lastName: lastName.trim(),
    displayName: displayName.trim(),
  });
}

export async function savePhoneStep(accountId: string, orgId: string, phone: string) {
  await apiPut(`/accounts/${accountId}/contacts`, {
    orgId,
    phoneE164: phone.trim() || null,
  });
}

export async function saveTimezoneStep(profileId: string, timezone: string) {
  await apiPut(`/profiles/${profileId}`, { timezone });
}

export async function saveStudentStep(
  profileId: string,
  orgId: string,
  birthYear: number | null,
  gradeLevel: string | null,
) {
  await apiPut(`/profiles/${profileId}/onboarding/student`, {
    orgId,
    birthYear,
    gradeLevel,
  });
}

export async function saveLocationStep(
  profileId: string,
  city: string,
  region: string,
  postalCode: string,
  countryCode: string,
) {
  await apiPut(`/profiles/${profileId}/location`, {
    city: city.trim() || null,
    region: region.trim() || null,
    postalCode: postalCode.trim() || null,
    countryCode,
  });
}

export async function saveEducatorProfileStep(
  profileId: string,
  orgId: string,
  subjects: string[],
  gradeLevels: string[],
) {
  await apiPut(`/profiles/${profileId}/onboarding/teaching`, {
    orgId,
    subjects,
    gradeLevels,
  });
}

export async function saveEducatorAvailabilityStep(
  profileId: string,
  orgId: string,
  classTypes: string[],
  weeklyCommitment: number | null,
  availability: DayAvailability,
) {
  await apiPut(`/profiles/${profileId}/educator-availability`, {
    orgId,
    classTypes,
    weeklyCommitment,
    availability,
  });
}

export async function completeOnboarding(accountId: string) {
  await apiPost(`/accounts/${accountId}/onboarding-complete`, {});
}

export function fetchTimezoneLocationHint(
  timezone: string,
): Promise<LocationSuggestion | null> {
  return apiGet(`/profiles/location-hint?timezone=${encodeURIComponent(timezone)}`);
}
