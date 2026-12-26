'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { USER_SETTINGS_CARD_CLASS } from '@iconicedu/ui-web/components/sidebar/user-settings/user-settings.theme';
import {
  languageOptions,
  localeOptions,
  PROFILE_THEME_OPTIONS,
} from '@iconicedu/ui-web/components/sidebar/user-settings/constants';
import {
  AdminEditorPanel,
  AdminEditorTabList,
} from '@iconicedu/web/components/admin/admin-editor-tabs';
import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  BIRTH_YEAR_OPTIONS,
  Button,
  Checkbox,
  EducatorAvailabilityTab,
  EducatorProfileTab,
  type EducatorProfileFields,
  COMMUNICATION_STYLE_OPTIONS,
  MOTIVATION_STYLE_OPTIONS,
  INTEREST_OPTIONS,
  STRENGTH_OPTIONS,
  LEARNING_PREFERENCES_OPTIONS,
  getProfileCountryOptions,
  getProfileStateOptions,
  Input,
  Label,
  ProfileSaveBar,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StaffProfileTab,
  Tabs,
  TabsContent,
  Textarea,
  toast,
} from '@iconicedu/ui-web';
import { AdminField } from '@iconicedu/web/components/admin/admin-form';
import {
  BriefcaseBusiness,
  CalendarDays,
  Coins,
  ChevronRight,
  GraduationCap,
  History,
  Lightbulb,
  MapPin,
  School,
  SlidersHorizontal,
  ShieldCheck,
  UserRound,
  Users,
  Wand2,
  ListChecks,
  X,
  type LucideIcon,
  UserCheck,
  Wallet,
  KeyRound,
} from 'lucide-react';
import { currencyOptionsWith, getTimezoneOptions, isEmailShape } from '@iconicedu/utils';
import {
  EMPTY_DAY_AVAILABILITY,
  normalizeCountryCode,
  optionsForCountry,
  gradeLabel,
  type AdminAccountUpdateField,
  type AdminAccountUpdateInput,
  type AdminFamilyMemberVM,
  type AdminProfileDetailsInput,
  type AdminProfileDetailsResponse,
  type AdminUserSettingsInput,
  type ContactChannelVM,
  type EducatorAvailabilityInput,
  type EducatorProfileSaveInput,
  type EducatorProfileVM,
  type GradeLevel,
  type StaffProfileSaveInput,
  type StaffProfileVM,
} from '@iconicedu/shared-types';
import { TutorRatesAdminPanel } from './tutor-rates-admin-panel';

export type UserEditInitialData = {
  accountId: string;
  profileId: string | null;
  orgId: string;
  kind: string | null;
  email: string;
  displayName: string;
  firstName: string;
  lastName: string;
  bio: string;
  primaryRole: string;
  roleStatus: string;
  timezone: string;
  countryName: string;
  // contact, preferences and address (same fields as the user's own settings)
  phoneE164: string;
  whatsappE164: string;
  locale: string;
  languagesSpoken: string[];
  themeKey: string;
  /** A parent's preferred currency (ISO 4217), or '' for the academy's. */
  preferredCurrency: string;
  /** Contact channels that receive notifications. */
  preferredContactChannels: ContactChannelVM[];
  city: string;
  region: string;
  postalCode: string;
  // child
  birthYear: number | null;
  schoolName: string;
  schoolYear: string;
  gradeLevel?: GradeLevel | '';
  countryCode?: string;
  motivationStyles?: string[];
  communicationStyles?: string[];
  interests: string[];
  strengths: string[];
  learningPreferences: string[];
  confidenceLevel: string;
  /**
   * Family links: a student's parents/guardians or a parent's children.
   * `null` when they could not be loaded.
   */
  familyMembers: AdminFamilyMemberVM[] | null;
  // educator
  tutorProfile?: (EducatorProfileFields & Pick<EducatorProfileVM, 'availability'>) | null;
  // staff
  staffProfile?: StaffProfileVM | null;
};

const ROLE_OPTIONS = [
  { value: 'guardian', label: 'Parent' },
  { value: 'educator', label: 'Tutor' },
  { value: 'child', label: 'Student' },
  { value: 'staff', label: 'Staff' },
  { value: 'admin', label: 'Admin' },
  { value: 'owner', label: 'Owner' },
];

const ROLE_STATUS_OPTIONS = [
  { value: 'unassigned', label: 'Unassigned' },
  { value: 'pending', label: 'Pending review' },
  { value: 'active', label: 'Approved' },
  { value: 'blocked', label: 'Blocked' },
];

const E164_PATTERN = /^\+[1-9]\d{6,14}$/;

const CONFIDENCE_OPTIONS = [
  { value: 'unset', label: 'Not set' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
];

/* -------------------------------------------------------------------------- */
/* Tabs                                                                        */
/* -------------------------------------------------------------------------- */

export type UserEditTabId =
  | 'account'
  | 'profile'
  | 'preferences'
  | 'location'
  | 'school'
  | 'learning'
  | 'family'
  | 'tutor'
  | 'availability'
  | 'rates'
  | 'self-service'
  | 'lessons'
  | 'earnings'
  | 'staff'
  | 'assignments'
  | 'access'
  | 'history';

type TabDef = { id: UserEditTabId; label: string; icon: LucideIcon };

const GENERAL_TABS: TabDef[] = [
  { id: 'account', label: 'Account', icon: ShieldCheck },
  { id: 'profile', label: 'Profile', icon: UserRound },
  { id: 'preferences', label: 'Preferences', icon: SlidersHorizontal },
  { id: 'location', label: 'Location', icon: MapPin },
];

/**
 * Role-specific tabs always follow the shared Account → Profile → Preferences →
 * Location tabs, and mirror the sections each role edits in their own settings.
 */
export function getRoleTabs(
  kind: string | null,
  {
    hasTutorProfile = false,
    hasStaffProfile = false,
    hasTutorRates = false,
    hasAssignments = false,
    hasAccess = false,
    hasSelfService = false,
    hasLessons = false,
    hasEarnings = false,
  } = {},
): TabDef[] {
  switch (kind) {
    case 'child':
      return [
        { id: 'school', label: 'School', icon: School },
        { id: 'learning', label: 'Learning', icon: Lightbulb },
        { id: 'family', label: 'Family', icon: Users },
      ];
    case 'guardian':
      return [{ id: 'family', label: 'Family', icon: Users }];
    case 'staff':
      return [
        ...(hasStaffProfile
          ? [{ id: 'staff' as const, label: 'Staff profile', icon: BriefcaseBusiness }]
          : []),
        ...(hasAssignments
          ? [{ id: 'assignments' as const, label: 'Looks after', icon: UserCheck }]
          : []),
        ...(hasAccess
          ? [{ id: 'access' as const, label: 'Access', icon: KeyRound }]
          : []),
      ];
    case 'educator':
      return hasTutorProfile
        ? [
            { id: 'tutor', label: 'Tutor profile', icon: GraduationCap },
            { id: 'availability', label: 'Availability', icon: CalendarDays },
            ...(hasTutorRates
              ? [{ id: 'rates' as const, label: 'Rates', icon: Coins }]
              : []),
            ...(hasSelfService
              ? [{ id: 'self-service' as const, label: 'Self-service', icon: Wand2 }]
              : []),
            ...(hasLessons
              ? [{ id: 'lessons' as const, label: 'Lessons', icon: ListChecks }]
              : []),
            ...(hasEarnings
              ? [{ id: 'earnings' as const, label: 'Earnings', icon: Wallet }]
              : []),
          ]
        : [];
    default:
      return [];
  }
}

/** Tabs whose fields are saved by the shared save bar; the rest save themselves. */
const SAVE_BAR_TABS = new Set<UserEditTabId>([
  'account',
  'profile',
  'preferences',
  'location',
  'school',
  'learning',
]);

/* -------------------------------------------------------------------------- */
/* Form state                                                                  */
/* -------------------------------------------------------------------------- */

type FormValues = {
  email: string;
  primaryRole: string;
  roleStatus: string;
  displayName: string;
  firstName: string;
  lastName: string;
  bio: string;
  phoneE164: string;
  whatsappE164: string;
  timezone: string;
  locale: string;
  languagesSpoken: string[];
  themeKey: string;
  preferredCurrency: string;
  preferredContactChannels: ContactChannelVM[];
  countryName: string;
  region: string;
  city: string;
  postalCode: string;
  birthYear: string;
  schoolName: string;
  schoolYear: string;
  gradeLevel: GradeLevel | '';
  confidenceLevel: string;
  interests: string[];
  strengths: string[];
  learningPreferences: string[];
  motivationStyles: string[];
  communicationStyles: string[];
};

const FIELD_TAB: Record<keyof FormValues, UserEditTabId> = {
  email: 'account',
  primaryRole: 'account',
  roleStatus: 'account',
  displayName: 'profile',
  firstName: 'profile',
  lastName: 'profile',
  bio: 'profile',
  phoneE164: 'account',
  whatsappE164: 'account',
  timezone: 'preferences',
  locale: 'preferences',
  languagesSpoken: 'preferences',
  themeKey: 'preferences',
  preferredCurrency: 'preferences',
  preferredContactChannels: 'account',
  countryName: 'location',
  region: 'location',
  city: 'location',
  postalCode: 'location',
  birthYear: 'school',
  schoolName: 'school',
  schoolYear: 'school',
  gradeLevel: 'school',
  confidenceLevel: 'learning',
  interests: 'learning',
  strengths: 'learning',
  learningPreferences: 'learning',
  motivationStyles: 'learning',
  communicationStyles: 'learning',
};

/** Fields persisted by /api/admin/users/update-user; the rest go to the apps/api details endpoint. */
const ACCOUNT_FIELDS = new Set<keyof FormValues>([
  'email',
  'primaryRole',
  'roleStatus',
  'displayName',
  'firstName',
  'lastName',
  'bio',
  'phoneE164',
  'whatsappE164',
  'timezone',
  'locale',
  'languagesSpoken',
  'themeKey',
  'countryName',
  'region',
  'city',
  'postalCode',
]);

/** Fields saved through apps/api `PUT /admin/users/:orgId/accounts/:accountId/settings`. */
const SETTINGS_FIELDS = new Set<keyof FormValues>([
  'preferredCurrency',
  'preferredContactChannels',
]);

const CONTACT_CHANNEL_OPTIONS: Array<{ value: ContactChannelVM; label: string }> = [
  { value: 'email', label: 'By email' },
  { value: 'sms', label: 'By text message (SMS)' },
  { value: 'whatsapp', label: 'By WhatsApp' },
];

function toFormValues(data: UserEditInitialData): FormValues {
  return {
    email: data.email,
    primaryRole: data.primaryRole || 'unassigned',
    roleStatus: data.roleStatus || 'unassigned',
    displayName: data.displayName,
    firstName: data.firstName,
    lastName: data.lastName,
    bio: data.bio,
    phoneE164: data.phoneE164,
    whatsappE164: data.whatsappE164,
    timezone: data.timezone,
    locale: data.locale,
    languagesSpoken: data.languagesSpoken,
    themeKey: data.themeKey,
    preferredCurrency: data.preferredCurrency,
    preferredContactChannels: data.preferredContactChannels,
    countryName: data.countryName,
    region: data.region,
    city: data.city,
    postalCode: data.postalCode,
    birthYear: data.birthYear ? String(data.birthYear) : '',
    schoolName: data.schoolName,
    schoolYear: data.schoolYear,
    gradeLevel: data.gradeLevel ?? '',
    confidenceLevel: data.confidenceLevel,
    interests: data.interests,
    strengths: data.strengths,
    learningPreferences: data.learningPreferences,
    motivationStyles: data.motivationStyles ?? [],
    communicationStyles: data.communicationStyles ?? [],
  };
}

function changedFields(values: FormValues, baseline: FormValues) {
  return (Object.keys(values) as (keyof FormValues)[]).filter(
    (key) => JSON.stringify(values[key]) !== JSON.stringify(baseline[key]),
  );
}

/* -------------------------------------------------------------------------- */
/* Presentational building blocks                                              */
/* -------------------------------------------------------------------------- */

function SectionCard({
  title,
  description,
  children,
  className,
  bodyClassName,
}: {
  title?: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
  /** Layout for the content under the title (e.g. a grid). */
  bodyClassName?: string;
}) {
  return (
    <div className={cn(USER_SETTINGS_CARD_CLASS, 'p-4 sm:p-5', className)}>
      {title && (
        <div className="mb-4">
          <h3 className="text-sm font-semibold">{title}</h3>
          {description && (
            <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>
          )}
        </div>
      )}
      {bodyClassName ? <div className={bodyClassName}>{children}</div> : children}
    </div>
  );
}

function ProfileSelect({
  id,
  value,
  options,
  onChange,
}: {
  id: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
}) {
  const values = value && !options.includes(value) ? [value, ...options] : options;
  return (
    <Select
      value={value || 'unset'}
      onValueChange={(next) => onChange(next === 'unset' ? '' : next)}
    >
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="max-h-72">
        <SelectItem value="unset">Not set</SelectItem>
        {values.map((option) => (
          <SelectItem key={option} value={option}>
            {option}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function OptionsField({
  label,
  values,
  onChange,
  placeholder,
  options,
}: {
  label: string;
  values: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  options: string[];
}) {
  const [input, setInput] = React.useState('');
  const inputId = React.useId();
  const custom = values.filter((value) => !options.includes(value));

  const add = () => {
    const trimmed = input.trim();
    if (trimmed && !values.includes(trimmed)) onChange([...values, trimmed]);
    setInput('');
  };

  return (
    <fieldset className={cn(USER_SETTINGS_CARD_CLASS, 'space-y-3 p-4 sm:p-5')}>
      <div className="flex items-baseline justify-between gap-2">
        <legend className="text-sm font-semibold">{label}</legend>
        <span className="text-xs text-muted-foreground">
          {values.length ? `${values.length} selected` : 'None selected'}
        </span>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {options.map((option) => (
          <label
            key={option}
            className="flex cursor-pointer items-center gap-2 rounded-lg border border-border/70 px-3 py-2 text-sm transition-colors hover:bg-muted/50 has-[[data-state=checked]]:border-primary/50 has-[[data-state=checked]]:bg-primary/5"
          >
            <Checkbox
              checked={values.includes(option)}
              onCheckedChange={(checked) =>
                onChange(
                  checked
                    ? [...values, option]
                    : values.filter((value) => value !== option),
                )
              }
            />
            {option}
          </label>
        ))}
      </div>
      {custom.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {custom.map((value) => (
            <span
              key={value}
              className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/5 px-2.5 py-0.5 text-xs"
            >
              {value}
              <button
                type="button"
                onClick={() => onChange(values.filter((x) => x !== value))}
                className="rounded-full text-muted-foreground hover:text-foreground"
                aria-label={`Remove ${value}`}
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <Label htmlFor={inputId} className="sr-only">
          Add custom {label.toLowerCase()}
        </Label>
        <Input
          id={inputId}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
          placeholder={placeholder ?? `Add other ${label.toLowerCase()}…`}
          className="h-8 text-sm"
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={add}
          disabled={!input.trim()}
        >
          Add
        </Button>
      </div>
    </fieldset>
  );
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?';
}

/* -------------------------------------------------------------------------- */
/* Form                                                                        */
/* -------------------------------------------------------------------------- */

export function UserEditForm({
  orgSlug,
  initialData,
  initialTab,
  tutorRatesEnabled = false,
  tutorRatesEditable = true,
  readOnly = false,
  roleLocked = false,
  assignmentsPanel,
  accessPanel,
  selfServicePanel,
  lessonsPanel,
  earningsPanel,
  historyPanel,
}: {
  orgSlug: string;
  initialData: UserEditInitialData;
  initialTab?: string;
  /** Tutoring booking is on: staff see and set this tutor's rates. */
  tutorRatesEnabled?: boolean;
  /** The caller may change those rates (`billing.settings`). */
  tutorRatesEditable?: boolean;
  /** The caller may see this person but not edit them (`users.update`). */
  readOnly?: boolean;
  /**
   * The caller may edit this person through a team but not change their role or approval,
   * which needs `users.update` from their own role (ADR-037).
   */
  roleLocked?: boolean;
  /** The families and classrooms this staff member looks after. */
  assignmentsPanel?: React.ReactNode;
  /** Where this staff member's permissions come from (ADR-037); for `roles.manage`. */
  accessPanel?: React.ReactNode;
  /** What this tutor may do themselves (ADR-032). */
  selfServicePanel?: React.ReactNode;
  /** This tutor's lesson counts (ADR-032). */
  lessonsPanel?: React.ReactNode;
  /** This tutor's pay, cover-ups and payouts (ADR-037: the role, or a team with the tutor). */
  earningsPanel?: React.ReactNode;
  /** What was done to this person and their family (ADR-031). */
  historyPanel?: React.ReactNode;
}) {
  const router = useRouter();
  const kind = initialData.kind;
  const tutor = kind === 'educator' ? initialData.tutorProfile : null;

  const staffProfile = kind === 'staff' ? (initialData.staffProfile ?? null) : null;

  const hasAssignments = Boolean(assignmentsPanel);
  const roleTabs = React.useMemo(
    () =>
      getRoleTabs(kind, {
        hasTutorProfile: Boolean(tutor),
        hasStaffProfile: Boolean(staffProfile),
        hasTutorRates: tutorRatesEnabled && Boolean(initialData.profileId),
        hasAssignments,
        hasAccess: Boolean(accessPanel),
        hasSelfService: Boolean(selfServicePanel),
        hasLessons: Boolean(lessonsPanel),
        hasEarnings: Boolean(earningsPanel),
      }),
    [
      kind,
      tutor,
      staffProfile,
      tutorRatesEnabled,
      initialData.profileId,
      hasAssignments,
      accessPanel,
      selfServicePanel,
      lessonsPanel,
      earningsPanel,
    ],
  );
  const historyTabs = React.useMemo<TabDef[]>(
    () => (historyPanel ? [{ id: 'history', label: 'History', icon: History }] : []),
    [historyPanel],
  );
  const allTabs = React.useMemo(
    () => [...GENERAL_TABS, ...roleTabs, ...historyTabs],
    [roleTabs, historyTabs],
  );
  const [activeTab, setActiveTab] = React.useState<UserEditTabId>(
    () => allTabs.find(({ id }) => id === initialTab)?.id ?? ('account' as UserEditTabId),
  );

  const [values, setValues] = React.useState(() => toFormValues(initialData));
  const [baseline, setBaseline] = React.useState(values);
  const [saving, setSaving] = React.useState(false);
  /** Errors shown on the account fields; a field's error clears as it is edited. */
  const [fieldErrors, setFieldErrors] = React.useState<
    Partial<Record<AdminAccountUpdateField, string>>
  >({});
  const set = React.useCallback(
    <K extends keyof FormValues>(key: K) =>
      (value: FormValues[K]) => {
        setValues((prev) => ({ ...prev, [key]: value }));
        setFieldErrors((prev) => {
          if (!(key in prev)) return prev;
          const next = { ...prev };
          delete next[key as AdminAccountUpdateField];
          return next;
        });
      },
    [],
  );
  // Students added by a parent sign in through them, so they may have no email.
  const emailRequired = kind !== 'child';

  const dirty = React.useMemo(() => changedFields(values, baseline), [values, baseline]);
  const dirtyTabs = React.useMemo(
    () => new Set(dirty.map((key) => FIELD_TAB[key])),
    [dirty],
  );
  const dirtyTabLabels = allTabs
    .filter(({ id }) => dirtyTabs.has(id))
    .map(({ label }) => label);

  const countries = React.useMemo(getProfileCountryOptions, []);
  const countryOptions = React.useMemo(
    () => [...new Set(countries.map(({ name }) => name))],
    [countries],
  );
  const timezones = React.useMemo(() => getTimezoneOptions().map(({ name }) => name), []);
  const currencyPickerOptions = React.useMemo(
    () => currencyOptionsWith(initialData.preferredCurrency),
    [initialData.preferredCurrency],
  );
  const gradeCountry = normalizeCountryCode(
    countries.find(({ name }) => name === values.countryName)?.isoCode ??
      initialData.countryCode,
  );
  const gradeOptions = optionsForCountry(gradeCountry);
  const countryIsoCode =
    countries.find(({ name }) => name === values.countryName)?.isoCode ??
    (values.countryName === initialData.countryName ? initialData.countryCode : null);
  const stateOptions = React.useMemo(
    () => getProfileStateOptions(countryIsoCode),
    [countryIsoCode],
  );

  // Warn before leaving with unsaved changes.
  React.useEffect(() => {
    if (!dirty.length) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty.length]);

  // Keep the active tab in the URL so refresh and shared links reopen it.
  const changeTab = (next: string) => {
    setActiveTab(next as UserEditTabId);
    const url = new URL(window.location.href);
    if (next === 'account') url.searchParams.delete('tab');
    else url.searchParams.set('tab', next);
    window.history.replaceState(window.history.state, '', url);
  };
  const saveDetails = async (details: AdminProfileDetailsInput) => {
    if (!initialData.profileId) throw new Error('This user has no profile yet');
    await createApiClient(createSupabaseBrowserClient()).put<AdminProfileDetailsResponse>(
      `/admin/users/${initialData.orgId}/profiles/${initialData.profileId}/details`,
      details,
    );
  };

  const showFieldErrors = (errors: Partial<Record<AdminAccountUpdateField, string>>) => {
    setFieldErrors(errors);
    changeTab('account');
    toast.error('Check the highlighted fields.');
  };

  const handleSave = async () => {
    const errors: Partial<Record<AdminAccountUpdateField, string>> = {};
    const email = values.email.trim();
    if (!email) {
      if (emailRequired) errors.email = 'Enter an email address.';
    } else if (!isEmailShape(email)) errors.email = 'Enter a valid email address.';
    for (const key of ['phoneE164', 'whatsappE164'] as const) {
      const number = values[key].trim();
      if (number && !E164_PATTERN.test(number))
        errors[key] = 'Use international format, e.g. +14155550123.';
    }
    if (Object.keys(errors).length) {
      showFieldErrors(errors);
      return;
    }
    const accountChanged = dirty.some((key) => ACCOUNT_FIELDS.has(key));
    const settingsChanged = dirty.some((key) => SETTINGS_FIELDS.has(key));
    const studentChanged =
      Boolean(initialData.profileId) &&
      kind === 'child' &&
      dirty.some((key) => !ACCOUNT_FIELDS.has(key) && !SETTINGS_FIELDS.has(key));
    if (!accountChanged && !settingsChanged && !studentChanged) return;

    setSaving(true);
    try {
      if (accountChanged) {
        const accountUpdate: AdminAccountUpdateInput = {
          email: values.email.trim() || null,
          displayName: values.displayName.trim(),
          firstName: values.firstName.trim(),
          lastName: values.lastName.trim(),
          ...(kind !== 'child' ? { bio: values.bio.trim() } : {}),
          phoneE164: values.phoneE164.trim(),
          whatsappE164: values.whatsappE164.trim(),
          timezone: values.timezone.trim(),
          locale: values.locale,
          languagesSpoken: values.languagesSpoken,
          themeKey: values.themeKey,
          countryName: values.countryName.trim(),
          ...(values.countryName !== baseline.countryName
            ? {
                countryCode:
                  countries.find(({ name }) => name === values.countryName)?.isoCode ??
                  '',
              }
            : {}),
          region: values.region.trim(),
          city: values.city.trim(),
          postalCode: values.postalCode.trim(),
          primaryRole: values.primaryRole,
          roleStatus: values.roleStatus,
        };
        await createApiClient(
          createSupabaseBrowserClient(),
        ).put<AdminProfileDetailsResponse>(
          `/admin/users/${initialData.orgId}/accounts/${initialData.accountId}`,
          accountUpdate,
        );
      }

      if (settingsChanged) {
        const currencyChanged = dirty.includes('preferredCurrency');
        const body: AdminUserSettingsInput = {
          ...(currencyChanged && initialData.profileId
            ? {
                profileId: initialData.profileId,
                preferredCurrency: values.preferredCurrency || null,
              }
            : {}),
          ...(dirty.includes('preferredContactChannels')
            ? { preferredContactChannels: values.preferredContactChannels }
            : {}),
        };
        await createApiClient(
          createSupabaseBrowserClient(),
        ).put<AdminProfileDetailsResponse>(
          `/admin/users/${initialData.orgId}/accounts/${initialData.accountId}/settings`,
          body,
        );
      }

      if (studentChanged) {
        await saveDetails({
          kind: 'child',
          birthYear: values.birthYear ? Number(values.birthYear) : null,
          schoolName: values.schoolName.trim(),
          schoolYear: values.schoolYear.trim(),
          ...(values.gradeLevel && values.gradeLevel !== baseline.gradeLevel
            ? { gradeLevel: values.gradeLevel }
            : {}),
          motivationStyles: values.motivationStyles,
          communicationStyles: values.communicationStyles,
          interests: values.interests,
          strengths: values.strengths,
          learningPreferences: values.learningPreferences,
          confidenceLevel: values.confidenceLevel.trim(),
        });
      }

      setBaseline(values);
      toast.success('Changes saved');
      router.refresh();
    } catch (error) {
      const field =
        error instanceof ApiHttpError
          ? (error.body as { field?: AdminAccountUpdateField } | undefined)?.field
          : undefined;
      if (field)
        showFieldErrors({ [field]: error instanceof Error ? error.message : '' });
      else toast.error(error instanceof Error ? error.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  /** Role sections that save themselves (tutor, availability, staff). */
  const saveRoleSection = async (details: AdminProfileDetailsInput, message: string) => {
    try {
      await saveDetails(details);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to save');
      throw error;
    }
    toast.success(message);
    router.refresh();
  };

  const saveTutorProfile = (input: EducatorProfileSaveInput) =>
    saveRoleSection(
      {
        kind: 'educator',
        details: {
          headline: input.headline ?? null,
          subjects: input.subjects ?? [],
          gradeLevels: input.gradeLevels ?? [],
          featuredVideoIntroUrl: input.featuredVideoIntroUrl ?? null,
          education: input.education ?? null,
          experienceYears: input.experienceYears ?? null,
          certifications: input.certifications ?? [],
          ageGroups: input.ageGroups ?? [],
          curriculumTags: input.curriculumTags ?? [],
        },
      },
      'Tutor profile saved',
    );

  const saveTutorAvailability = (input: EducatorAvailabilityInput) =>
    saveRoleSection(
      {
        kind: 'educator',
        availability: {
          classTypes: input.classTypes ?? [],
          weeklyCommitment: input.weeklyCommitment ?? 0,
          availability: input.availability ?? EMPTY_DAY_AVAILABILITY,
        },
      },
      'Availability saved',
    );

  const saveStaffProfile = (input: StaffProfileSaveInput) =>
    saveRoleSection(
      {
        kind: 'staff',
        jobTitle: input.jobTitle ?? null,
        department: input.department ?? null,
        specialties: input.specialties ?? [],
        weeklyAvailability: input.weeklyAvailability ?? null,
      },
      'Staff profile saved',
    );

  const familyMembers = initialData.familyMembers;

  return (
    <Tabs
      value={activeTab}
      onValueChange={changeTab}
      className="gap-0 [&_[data-slot=button]]:rounded-md [&_[data-slot=input]]:rounded-md [&_[data-slot=select-trigger]]:rounded-md [&_[data-slot=textarea]]:rounded-md"
    >
      <div className="flex min-w-0 flex-col gap-6">
        <AdminEditorTabList
          label="Edit user sections"
          groups={[GENERAL_TABS, roleTabs, historyTabs].map((group) =>
            group.map((tab) => ({ ...tab, dirty: dirtyTabs.has(tab.id) })),
          )}
        />

        {/* Without the Edit people permission the profile is shown but cannot change. */}
        <fieldset disabled={readOnly} className="m-0 min-w-0 border-0 p-0">
          <TabsContent value="account">
            <AdminEditorPanel
              title="Account access"
              description="Sign-in email, role and approval status."
            >
              <SectionCard className="space-y-4">
                <AdminField
                  id="edit-email"
                  label="Email"
                  required={emailRequired}
                  description={
                    emailRequired
                      ? 'Used to sign in.'
                      : 'Optional. A student without one is managed by their parent.'
                  }
                  error={fieldErrors.email}
                >
                  <Input
                    id="edit-email"
                    type="email"
                    value={values.email}
                    onChange={(e) => set('email')(e.target.value)}
                    placeholder="user@example.com"
                  />
                </AdminField>
                <fieldset
                  disabled={roleLocked}
                  className="m-0 grid min-w-0 grid-cols-1 gap-4 border-0 p-0 sm:grid-cols-2"
                >
                  <AdminField id="edit-role" label="Role">
                    <Select
                      value={values.primaryRole}
                      onValueChange={set('primaryRole')}
                      disabled={roleLocked}
                    >
                      <SelectTrigger id="edit-role" className="w-full">
                        <SelectValue placeholder="Select role" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="unassigned">Unassigned</SelectItem>
                        {ROLE_OPTIONS.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </AdminField>
                  <AdminField id="edit-role-status" label="Role status">
                    <Select
                      value={values.roleStatus}
                      onValueChange={set('roleStatus')}
                      disabled={roleLocked}
                    >
                      <SelectTrigger id="edit-role-status" className="w-full">
                        <SelectValue placeholder="Select status" />
                      </SelectTrigger>
                      <SelectContent>
                        {ROLE_STATUS_OPTIONS.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </AdminField>
                  {roleLocked ? (
                    <p className="text-sm text-muted-foreground sm:col-span-2">
                      Changing someone’s role or approval needs Edit users from your own
                      role.
                    </p>
                  ) : null}
                </fieldset>
              </SectionCard>
              <SectionCard
                title="Contact numbers"
                description="International format, e.g. +14155550123. Changing a number clears its verification."
                bodyClassName="grid grid-cols-1 gap-4 sm:grid-cols-2"
              >
                <AdminField id="edit-phone" label="Phone" error={fieldErrors.phoneE164}>
                  <Input
                    id="edit-phone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="off"
                    value={values.phoneE164}
                    onChange={(e) => set('phoneE164')(e.target.value)}
                    placeholder="+14155550123"
                  />
                </AdminField>
                <AdminField
                  id="edit-whatsapp"
                  label="WhatsApp"
                  error={fieldErrors.whatsappE164}
                >
                  <Input
                    id="edit-whatsapp"
                    type="tel"
                    inputMode="tel"
                    autoComplete="off"
                    value={values.whatsappE164}
                    onChange={(e) => set('whatsappE164')(e.target.value)}
                    placeholder="+14155550123"
                  />
                </AdminField>
              </SectionCard>
              <fieldset className={cn(USER_SETTINGS_CARD_CLASS, 'space-y-3 p-4 sm:p-5')}>
                <legend className="text-sm font-semibold">Notifications</legend>
                <p className="text-xs text-muted-foreground">
                  Where the user receives notifications, as in their own account settings.
                </p>
                <div className="flex flex-wrap gap-2">
                  {CONTACT_CHANNEL_OPTIONS.map(({ value, label }) => (
                    <label
                      key={value}
                      className="flex cursor-pointer items-center gap-2 rounded-lg border border-border/70 px-3 py-2 text-sm transition-colors hover:bg-muted/50 has-[[data-state=checked]]:border-primary/50 has-[[data-state=checked]]:bg-primary/5"
                    >
                      <Checkbox
                        checked={values.preferredContactChannels.includes(value)}
                        onCheckedChange={(checked) =>
                          set('preferredContactChannels')(
                            checked
                              ? [...values.preferredContactChannels, value]
                              : values.preferredContactChannels.filter(
                                  (channel) => channel !== value,
                                ),
                          )
                        }
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>
            </AdminEditorPanel>
          </TabsContent>

          <TabsContent value="profile">
            <AdminEditorPanel
              title="Profile"
              description="Name and identity shown across the app."
            >
              <SectionCard className="space-y-4">
                <AdminField id="edit-display-name" label="Display name">
                  <Input
                    id="edit-display-name"
                    value={values.displayName}
                    onChange={(e) => set('displayName')(e.target.value)}
                    placeholder="Display name"
                  />
                </AdminField>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <AdminField id="edit-first-name" label="First name">
                    <Input
                      id="edit-first-name"
                      value={values.firstName}
                      onChange={(e) => set('firstName')(e.target.value)}
                      placeholder="First name"
                    />
                  </AdminField>
                  <AdminField id="edit-last-name" label="Last name">
                    <Input
                      id="edit-last-name"
                      value={values.lastName}
                      onChange={(e) => set('lastName')(e.target.value)}
                      placeholder="Last name"
                    />
                  </AdminField>
                </div>
                {(kind === 'educator' || kind === 'guardian' || kind === 'staff') && (
                  <AdminField id="edit-bio" label="Bio">
                    <Textarea
                      id="edit-bio"
                      value={values.bio}
                      onChange={(e) => set('bio')(e.target.value)}
                      placeholder="Short bio"
                      rows={4}
                    />
                  </AdminField>
                )}
              </SectionCard>
            </AdminEditorPanel>
          </TabsContent>

          <TabsContent value="preferences">
            <AdminEditorPanel
              title="Preferences"
              description="Time, language, appearance and currency settings, as in the user's own settings."
            >
              <SectionCard
                title="Time and language"
                bodyClassName="grid grid-cols-1 gap-4 sm:grid-cols-2"
              >
                <AdminField
                  id="edit-timezone"
                  label="Timezone"
                  description="Used for schedules."
                >
                  <ProfileSelect
                    id="edit-timezone"
                    value={values.timezone}
                    onChange={set('timezone')}
                    options={timezones}
                  />
                </AdminField>
                <AdminField
                  id="edit-locale"
                  label="Locale"
                  description="Date and number formats."
                >
                  <Select
                    value={values.locale || 'unset'}
                    onValueChange={(next) => set('locale')(next === 'unset' ? '' : next)}
                  >
                    <SelectTrigger id="edit-locale" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="unset">Not set</SelectItem>
                      {values.locale &&
                        !localeOptions.some(({ value }) => value === values.locale) && (
                          <SelectItem value={values.locale}>{values.locale}</SelectItem>
                        )}
                      {localeOptions.map(({ value, label }) => (
                        <SelectItem key={value} value={value}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </AdminField>
              </SectionCard>
              <fieldset className={cn(USER_SETTINGS_CARD_CLASS, 'space-y-3 p-4 sm:p-5')}>
                <div className="flex items-baseline justify-between gap-2">
                  <legend className="text-sm font-semibold">Languages spoken</legend>
                  <span className="text-xs text-muted-foreground">
                    {values.languagesSpoken.length
                      ? `${values.languagesSpoken.length} selected`
                      : 'None selected'}
                  </span>
                </div>
                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {languageOptions.map(({ value, label }) => (
                    <label
                      key={value}
                      className="flex cursor-pointer items-center gap-2 rounded-lg border border-border/70 px-3 py-2 text-sm transition-colors hover:bg-muted/50 has-[[data-state=checked]]:border-primary/50 has-[[data-state=checked]]:bg-primary/5"
                    >
                      <Checkbox
                        checked={values.languagesSpoken.includes(value)}
                        onCheckedChange={(checked) =>
                          set('languagesSpoken')(
                            checked
                              ? [...values.languagesSpoken, value]
                              : values.languagesSpoken.filter((code) => code !== value),
                          )
                        }
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>
              <SectionCard title="Appearance">
                <AdminField
                  id="edit-theme"
                  label="Accent colour"
                  description="The colour the user sees across their app."
                  className="sm:max-w-xs"
                >
                  <Select
                    value={values.themeKey || 'unset'}
                    onValueChange={(next) =>
                      set('themeKey')(next === 'unset' ? '' : next)
                    }
                  >
                    <SelectTrigger id="edit-theme" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      <SelectItem value="unset">Default</SelectItem>
                      {PROFILE_THEME_OPTIONS.map(({ value, label }) => (
                        <SelectItem key={value} value={value}>
                          <span className="flex items-center gap-2">
                            <span
                              aria-hidden
                              className={cn(
                                `theme-${value}`,
                                'theme-swatch h-3.5 w-3.5 shrink-0 rounded-full',
                              )}
                            />
                            {label}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </AdminField>
              </SectionCard>
              {initialData.profileId && kind === 'guardian' ? (
                <SectionCard title="Currency">
                  <AdminField
                    id="edit-preferred-currency"
                    label="Preferred currency"
                    description="Their family is billed in this currency when billing starts, if the academy offers it. Change a family's billing currency on its billing page."
                    className="sm:max-w-xs"
                  >
                    <Select
                      value={values.preferredCurrency || 'unset'}
                      onValueChange={(next) =>
                        set('preferredCurrency')(next === 'unset' ? '' : next)
                      }
                    >
                      <SelectTrigger id="edit-preferred-currency" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="max-h-72">
                        <SelectItem value="unset">The academy’s currency</SelectItem>
                        {currencyPickerOptions.map(({ value, label }) => (
                          <SelectItem key={value} value={value}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </AdminField>
                </SectionCard>
              ) : null}
            </AdminEditorPanel>
          </TabsContent>

          <TabsContent value="location">
            <AdminEditorPanel
              title="Location"
              description="Address details used for scheduling and localised experiences."
            >
              <SectionCard className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <AdminField
                  id="edit-country"
                  label="Country"
                  description={
                    kind === 'child'
                      ? 'Sets the grade system on the School tab.'
                      : undefined
                  }
                >
                  <ProfileSelect
                    id="edit-country"
                    value={values.countryName}
                    onChange={(countryName) => {
                      const nextStates = getProfileStateOptions(
                        countries.find(({ name }) => name === countryName)?.isoCode,
                      );
                      setValues((prev) => ({
                        ...prev,
                        countryName,
                        // A state from the previous country no longer applies.
                        region:
                          nextStates.length && !nextStates.includes(prev.region)
                            ? ''
                            : prev.region,
                      }));
                    }}
                    options={countryOptions}
                  />
                </AdminField>
                <AdminField id="edit-region" label="State / region">
                  {stateOptions.length ? (
                    <ProfileSelect
                      id="edit-region"
                      value={values.region}
                      onChange={set('region')}
                      options={stateOptions}
                    />
                  ) : (
                    <Input
                      id="edit-region"
                      value={values.region}
                      onChange={(e) => set('region')(e.target.value)}
                      placeholder="State or region"
                    />
                  )}
                </AdminField>
                <AdminField id="edit-city" label="City">
                  <Input
                    id="edit-city"
                    value={values.city}
                    onChange={(e) => set('city')(e.target.value)}
                    placeholder="e.g. San Francisco"
                  />
                </AdminField>
                <AdminField id="edit-postal-code" label="Postal code">
                  <Input
                    id="edit-postal-code"
                    value={values.postalCode}
                    onChange={(e) => set('postalCode')(e.target.value)}
                    placeholder="e.g. 94103"
                  />
                </AdminField>
              </SectionCard>
            </AdminEditorPanel>
          </TabsContent>

          {kind === 'child' && (
            <>
              <TabsContent value="school">
                <AdminEditorPanel
                  title="School and grade"
                  description="Where the student studies and their current grade."
                >
                  <SectionCard className="space-y-4">
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <AdminField id="edit-school-name" label="School name">
                        <Input
                          id="edit-school-name"
                          value={values.schoolName}
                          onChange={(e) => set('schoolName')(e.target.value)}
                          placeholder="e.g. Springfield Elementary"
                        />
                      </AdminField>
                      <AdminField id="edit-school-year" label="Academic year">
                        <Input
                          id="edit-school-year"
                          value={values.schoolYear}
                          onChange={(e) => set('schoolYear')(e.target.value)}
                          placeholder="e.g. 2025–2026"
                        />
                      </AdminField>
                    </div>
                    <AdminField
                      id="edit-birth-year"
                      label="Birth year"
                      className="sm:max-w-xs"
                    >
                      <ProfileSelect
                        id="edit-birth-year"
                        value={values.birthYear}
                        onChange={set('birthYear')}
                        options={BIRTH_YEAR_OPTIONS.map(String)}
                      />
                    </AdminField>
                    <AdminField
                      id="edit-grade"
                      label="Grade level"
                      description={`Grades follow the ${values.countryName || 'default'} system.`}
                    >
                      <Select
                        value={values.gradeLevel}
                        onValueChange={(value) => set('gradeLevel')(value as GradeLevel)}
                      >
                        <SelectTrigger id="edit-grade" className="w-full">
                          <SelectValue placeholder="Select grade level" />
                        </SelectTrigger>
                        <SelectContent>
                          {values.gradeLevel &&
                            !gradeOptions.some(
                              ({ value }) => value === values.gradeLevel,
                            ) && (
                              <SelectItem value={values.gradeLevel}>
                                {gradeLabel(values.gradeLevel, gradeCountry)}
                              </SelectItem>
                            )}
                          {gradeOptions.map(({ value, label }) => (
                            <SelectItem key={value} value={value}>
                              {label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </AdminField>
                  </SectionCard>
                </AdminEditorPanel>
              </TabsContent>

              <TabsContent value="learning">
                <AdminEditorPanel
                  title="Learning profile"
                  description="Helps tutors tailor sessions to how this student learns."
                >
                  <div className="space-y-4">
                    <SectionCard>
                      <AdminField
                        id="edit-confidence"
                        label="Confidence level"
                        className="sm:max-w-xs"
                      >
                        <Select
                          value={values.confidenceLevel.toLowerCase() || 'unset'}
                          onValueChange={(value) =>
                            set('confidenceLevel')(value === 'unset' ? '' : value)
                          }
                        >
                          <SelectTrigger id="edit-confidence" className="w-full">
                            <SelectValue placeholder="Not set" />
                          </SelectTrigger>
                          <SelectContent>
                            {CONFIDENCE_OPTIONS.map((opt) => (
                              <SelectItem key={opt.value} value={opt.value}>
                                {opt.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </AdminField>
                    </SectionCard>
                    <OptionsField
                      label="Interests"
                      options={INTEREST_OPTIONS}
                      values={values.interests}
                      onChange={set('interests')}
                    />
                    <OptionsField
                      label="Strengths"
                      options={STRENGTH_OPTIONS}
                      values={values.strengths}
                      onChange={set('strengths')}
                    />
                    <OptionsField
                      label="Learning preferences"
                      options={LEARNING_PREFERENCES_OPTIONS}
                      values={values.learningPreferences}
                      onChange={set('learningPreferences')}
                    />
                    <OptionsField
                      label="Motivation styles"
                      options={MOTIVATION_STYLE_OPTIONS}
                      values={values.motivationStyles}
                      onChange={set('motivationStyles')}
                    />
                    <OptionsField
                      label="Communication styles"
                      options={COMMUNICATION_STYLE_OPTIONS}
                      values={values.communicationStyles}
                      onChange={set('communicationStyles')}
                    />
                  </div>
                </AdminEditorPanel>
              </TabsContent>
            </>
          )}

          {(kind === 'guardian' || kind === 'child') && (
            <TabsContent value="family">
              <AdminEditorPanel
                title={
                  kind === 'child' ? 'Linked parents and guardians' : 'Linked children'
                }
                description="Family links are managed from the Families page."
                actions={
                  <Button asChild variant="outline" size="sm">
                    <Link href={`/${orgSlug}/admin/users/families`}>
                      Manage family links
                    </Link>
                  </Button>
                }
              >
                <SectionCard className="p-0 sm:p-0">
                  {familyMembers?.length ? (
                    <ul className="divide-y divide-border/60">
                      {familyMembers.map((member) => (
                        <li key={member.accountId}>
                          <Link
                            href={`/${orgSlug}/admin/users/${member.accountId}`}
                            className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none sm:px-5"
                          >
                            <span
                              aria-hidden
                              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary"
                            >
                              {initials(member.displayName)}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium">
                                {member.displayName}
                              </span>
                              {member.email && member.email !== member.displayName && (
                                <span className="block truncate text-xs text-muted-foreground">
                                  {member.email}
                                </span>
                              )}
                            </span>
                            <span className="hidden shrink-0 rounded-full border border-border/70 px-2 py-0.5 text-xs capitalize text-muted-foreground sm:inline">
                              {member.relation ||
                                (kind === 'child' ? 'Guardian' : 'Child')}
                            </span>
                            <ChevronRight
                              aria-hidden
                              className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                            />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
                      <Users className="h-6 w-6 text-muted-foreground" aria-hidden />
                      <p className="text-sm text-muted-foreground">
                        {familyMembers === null
                          ? 'Family links could not be loaded. Refresh the page to try again.'
                          : kind === 'child'
                            ? 'No linked parents or guardians.'
                            : 'No linked children.'}
                      </p>
                    </div>
                  )}
                </SectionCard>
              </AdminEditorPanel>
            </TabsContent>
          )}

          {tutor && (
            <>
              <TabsContent
                value="tutor"
                forceMount
                hidden={activeTab !== 'tutor'}
                className="data-[state=inactive]:hidden"
              >
                <AdminEditorPanel
                  title="Tutor profile"
                  description="Subjects, grades and credentials shown to families. Saved separately."
                >
                  <EducatorProfileTab
                    embedded
                    educatorProfile={tutor}
                    onSave={saveTutorProfile}
                  />
                </AdminEditorPanel>
              </TabsContent>
              <TabsContent
                value="availability"
                forceMount
                hidden={activeTab !== 'availability'}
                className="data-[state=inactive]:hidden"
              >
                <AdminEditorPanel
                  title="Teaching availability"
                  description="Class types, weekly hours and schedule. Saved separately."
                >
                  <EducatorAvailabilityTab
                    embedded
                    initialClassTypes={tutor.availability?.classTypes}
                    initialWeeklyCommitment={tutor.availability?.weeklyCommitment}
                    initialAvailability={tutor.availability?.availability}
                    onSave={saveTutorAvailability}
                  />
                </AdminEditorPanel>
              </TabsContent>
              {tutorRatesEnabled && initialData.profileId ? (
                <TabsContent
                  value="rates"
                  hidden={activeTab !== 'rates'}
                  className="data-[state=inactive]:hidden"
                >
                  <AdminEditorPanel
                    title="Rates"
                    description="What this tutor is paid per lesson, by subject and by classroom. Saved separately."
                  >
                    <TutorRatesAdminPanel
                      orgId={initialData.orgId}
                      tutorProfileId={initialData.profileId}
                      canEdit={tutorRatesEditable}
                    />
                  </AdminEditorPanel>
                </TabsContent>
              ) : null}
            </>
          )}

          {staffProfile && (
            <TabsContent
              value="staff"
              forceMount
              hidden={activeTab !== 'staff'}
              className="data-[state=inactive]:hidden"
            >
              <AdminEditorPanel
                title="Staff profile"
                description="Role, specialties and weekly working hours. Saved separately."
              >
                <StaffProfileTab
                  embedded
                  staffProfile={staffProfile}
                  onSave={saveStaffProfile}
                />
              </AdminEditorPanel>
            </TabsContent>
          )}

          {kind === 'educator' && selfServicePanel ? (
            <TabsContent value="self-service">
              <AdminEditorPanel
                title="Self-service"
                description="What this tutor may do themselves. Each choice is saved at once; “same as” follows the subject or academy setting."
              >
                {selfServicePanel}
              </AdminEditorPanel>
            </TabsContent>
          ) : null}

          {kind === 'educator' && lessonsPanel ? (
            <TabsContent value="lessons">{lessonsPanel}</TabsContent>
          ) : null}

          {kind === 'educator' && earningsPanel ? (
            <TabsContent value="earnings">
              <AdminEditorPanel
                title="Earnings"
                description="Their estimated pay this month and next, cover-ups they owe and payouts recorded."
              >
                {earningsPanel}
              </AdminEditorPanel>
            </TabsContent>
          ) : null}

          {kind === 'staff' && assignmentsPanel ? (
            <TabsContent value="assignments">
              <AdminEditorPanel
                title="Looks after"
                description="The families and classrooms this person leads, or is on the team for. Change them from the family or classroom."
              >
                {assignmentsPanel}
              </AdminEditorPanel>
            </TabsContent>
          ) : null}

          {kind === 'staff' && accessPanel ? (
            <TabsContent value="access">
              <AdminEditorPanel
                title="Access"
                description="What this person may do, and whether it comes from their role or a team. Change roles in Settings, Roles, and teams from Teams."
              >
                {accessPanel}
              </AdminEditorPanel>
            </TabsContent>
          ) : null}

          {historyPanel ? (
            <TabsContent value="history">
              <AdminEditorPanel
                title="History"
                description="Changes to this person, their family and their billing, newest first."
              >
                {historyPanel}
              </AdminEditorPanel>
            </TabsContent>
          ) : null}

          {SAVE_BAR_TABS.has(activeTab) && !readOnly && (
            <ProfileSaveBar
              dirty={dirty.length > 0}
              dirtyMessage={`Unsaved changes in ${dirtyTabLabels.join(', ')}`}
              onSave={handleSave}
              onDiscard={() => setValues(baseline)}
              saving={saving}
            />
          )}
        </fieldset>
      </div>
    </Tabs>
  );
}
