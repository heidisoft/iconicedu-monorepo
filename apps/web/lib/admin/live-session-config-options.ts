import {
  LIVE_SESSION_PROVIDER_LABELS,
  type LiveSessionProviderVM,
} from '@iconicedu/shared-types';

export type AdminLiveSessionProviderOption = {
  value: LiveSessionProviderVM;
  label: string;
};

export const ADMIN_LIVE_SESSION_PROVIDER_OPTIONS: AdminLiveSessionProviderOption[] = [
  { value: 'daily', label: 'Daily Meetings' },
  { value: 'zoom', label: 'Zoom (Video SDK)' },
  { value: 'custom', label: 'External' },
];

/**
 * The providers a classroom editor offers: those Settings → Classrooms allows (all
 * of them when `allowed` is not given), plus the one the classroom already uses so
 * an older choice still shows.
 */
export function adminLiveSessionProviderOptions(
  allowed?: readonly LiveSessionProviderVM[] | null,
  current?: LiveSessionProviderVM | null,
): AdminLiveSessionProviderOption[] {
  const options = allowed
    ? ADMIN_LIVE_SESSION_PROVIDER_OPTIONS.filter(
        (option) => allowed.includes(option.value) || option.value === current,
      )
    : [...ADMIN_LIVE_SESSION_PROVIDER_OPTIONS];
  if (current && !options.some((option) => option.value === current))
    options.push({ value: current, label: LIVE_SESSION_PROVIDER_LABELS[current] });
  return options;
}
