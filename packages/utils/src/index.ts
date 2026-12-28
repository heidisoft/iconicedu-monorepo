export {
  type AnalyticsClient,
  type AnalyticsEventName,
  type UserTraits,
  type ScreenViewedProps,
  type ButtonClickedProps,
  type FormEventProps,
  type SearchProps,
  type MessageEventProps,
  type ErrorEventProps,
  type FunnelProps,
  type NotificationEventProps,
  AnalyticsEvent,
  createNoopAnalytics,
} from './analytics';

export {
  type ErrorReporter,
  type ObservedErrorInput,
  buildObservedErrorProperties,
  normalizeObservedError,
  reportObservedError,
  setGlobalErrorReporter,
} from './error-monitoring';

export {
  type DateStylePreset,
  type DateTimeStylePreset,
  type TimeStylePreset,
  formatDateTime,
  formatDate,
  formatTime,
  formatDateInTimezone,
  formatTimeInTimezone,
  resolveViewerTimezone,
  toZonedDateTime,
  toUtcFromLocal,
  isOvernight,
  buildOccurrenceKey,
  getLocalDateParts,
  getLocalDate,
  getLocalTime,
  isValidTimezone,
  formatCalendarDay,
  formatCalendarDays,
} from './time';

export {
  type TimezoneOption,
  DEFAULT_TIMEZONE,
  getTimezoneDisplayLabel,
  getTimezoneOptions,
  getTimezoneLocationHint,
  isTimezoneInCountry,
  timezoneForCountry,
  getBrowserTimezone,
  normalizeTimezone,
  countryCodeToEmoji,
} from './timezones';

export {
  INCOMPLETE_ONBOARDING_REAUTH_AFTER_MS,
  type SessionReauthPolicyInput,
  markLastActiveAt,
  shouldRequireReauthOnReturn,
} from './session-reauth';

export { buildSenderProfile, mapRowToMessageVM } from './message-mappers';
export {
  type AddablePersonaKind,
  type ScopedPreferenceInput,
  THEME_KEYS,
  THEME_KEY_SET,
  buildAvailablePersonas,
  evaluateAddablePersonas,
  mapAccountRowToVM,
  mapBaseProfile,
  mapFamilyLinkInviteRowToVM,
  mapNotificationDefaults,
  mapNotificationScopedDefaults,
  mapUserRoles,
  normalizeCertifications,
  normalizeIdentityVerificationStatus,
  normalizePermissionsScope,
  normalizeSessionNotesVisibility,
  personaLabel,
  resolveAvatarSource,
  resolveThemeKey,
} from './profile-view';
export {
  PRESENCE_AWAY_AFTER_MS,
  PRESENCE_OFFLINE_AFTER_MS,
  deriveDisplayStatusFromPresenceRow,
  mapProfilePresenceRowToVM,
} from './presence';

export {
  type LinkPreviewFetchOptions,
  type LinkPreviewHostResolver,
  type LinkPreviewMetadata,
  type LinkPreviewPinnedFetch,
  extractFirstUrl,
  fetchLinkPreviewMetadata,
  isPublicAddress,
  isSafeLinkPreviewUrl,
} from './link-preview';

export function groupBy<T, K extends string>(
  rows: T[],
  getKey: (row: T) => K,
): Map<K, T[]> {
  const map = new Map<K, T[]>();
  rows.forEach((row) => {
    const key = getKey(row);
    const bucket = map.get(key) ?? [];
    bucket.push(row);
    map.set(key, bucket);
  });
  return map;
}

export function createEnumNormalizer<T extends string>(allowedValues: readonly T[]) {
  return (raw: string | null | undefined): T | null => {
    if (raw != null && (allowedValues as readonly string[]).includes(raw)) {
      return raw as T;
    }
    return null;
  };
}
export * from './annotations/coordinates';
export * from './annotations/state';
export * from './annotations/participant-color';
export * from './mobile-app-links';
export * from './message-audience-policy';
export * from './channel-config';

export {
  convertMinor,
  currencyDisplayName,
  currencyForCountry,
  currencyMinorDigits,
  currencyOptions,
  currencyOptionsWith,
  type CurrencyOption,
  formatMinorMoney,
  formatMinorPlain,
  isCurrencyCode,
  majorToMinor,
  minorToMajor,
  supportedCurrencyCodes,
} from './currency';

export { isEmailShape } from './email';

export {
  CONTACT_DETAILS_MESSAGE,
  findContactDetails,
  type ContactDetailKind,
} from './contact-details';
export {
  DEFAULT_FEATURE_FLAG_TIMEOUT_MS,
  FEATURE_FLAG_APP_ENV_PROPERTY,
  FEATURE_FLAG_APP_ENVS,
  evaluatePosthogBooleanFlag,
  parseFeatureFlagValue,
  resolveFeatureFlagAppEnv,
  type EvaluatePosthogBooleanFlagInput,
  type FeatureFlagAppEnv,
  type FeatureFlagPersonProperties,
  type PosthogFlagConfig,
} from './feature-flags';
export * from './subjects';

export {
  type DayPeriod,
  type DayTimes,
  DAYS_SHOWN,
  addDaysToDate,
  dateOfWeekday,
  daysOfTimes,
  weeksOfTimes,
} from './day-times';
