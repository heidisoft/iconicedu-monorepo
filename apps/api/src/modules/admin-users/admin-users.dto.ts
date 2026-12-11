import { BadRequestException } from '@nestjs/common';
import {
  parseGradeLevel,
  type AdminProfileDetailsInput,
  type AdminUserSettingsInput,
  type DayAvailability,
  type EducatorGradeEntry,
} from '@iconicedu/shared-types';

const DAY_KEYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const CLASS_TYPES = ['one-one', 'small-groups'];
const MAX_TEXT = 2000;
const MAX_LIST = 50;

type Body = Record<string, unknown>;

function fail(message: string): never {
  throw new BadRequestException(message);
}

function optionalText(body: Body, key: string): string | null | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string' || value.length > MAX_TEXT) fail(`Invalid ${key}`);
  return value.trim() || null;
}

function optionalList(body: Body, key: string): string[] | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (
    !Array.isArray(value) ||
    value.length > MAX_LIST ||
    value.some((item) => typeof item !== 'string' || !item.trim() || item.length > 200)
  )
    fail(`Invalid ${key}`);
  return [...new Set((value as string[]).map((item) => item.trim()))];
}

function optionalInteger(
  body: Body,
  key: string,
  min: number,
  max: number,
): number | null | undefined {
  const value = body[key];
  if (value === undefined || value === null) return value as null | undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max)
    fail(`Invalid ${key}`);
  return value;
}

export function parseDayAvailability(value: unknown, key: string): DayAvailability {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`Invalid ${key}`);
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some((day) => !(DAY_KEYS as readonly string[]).includes(day)))
    fail(`Invalid ${key}`);
  return Object.fromEntries(
    DAY_KEYS.map((day) => {
      const hours = input[day] ?? [];
      if (
        !Array.isArray(hours) ||
        hours.some(
          (hour) =>
            typeof hour !== 'number' || !Number.isInteger(hour) || hour < 0 || hour > 23,
        )
      )
        fail(`Invalid ${key}`);
      return [day, [...new Set(hours as number[])].sort((a, b) => a - b)];
    }),
  ) as DayAvailability;
}

function parseGradeEntries(value: unknown): EducatorGradeEntry[] {
  if (!Array.isArray(value) || !value.length || value.length > MAX_LIST)
    fail('Select at least one grade');
  return value.map((entry) => {
    const gradeId =
      entry && typeof entry === 'object' && typeof entry.gradeId === 'string'
        ? parseGradeLevel(entry.gradeId)
        : null;
    if (!gradeId || gradeId !== entry.gradeId) fail('Invalid grade');
    return { gradeId };
  });
}

/** Validates and normalises the admin role-details body; `kind` selects the variant. */
export function parseAdminProfileDetails(input: unknown): AdminProfileDetailsInput {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    fail('Invalid request');
  const body = input as Body;

  switch (body.kind) {
    case 'child': {
      const gradeLevel = optionalText(body, 'gradeLevel');
      if (gradeLevel && !parseGradeLevel(gradeLevel)) fail('Invalid gradeLevel');
      return {
        kind: 'child',
        birthYear: optionalInteger(body, 'birthYear', 1900, new Date().getFullYear()),
        schoolName: optionalText(body, 'schoolName'),
        schoolYear: optionalText(body, 'schoolYear'),
        gradeLevel: gradeLevel ? parseGradeLevel(gradeLevel) : gradeLevel,
        interests: optionalList(body, 'interests'),
        strengths: optionalList(body, 'strengths'),
        learningPreferences: optionalList(body, 'learningPreferences'),
        motivationStyles: optionalList(body, 'motivationStyles'),
        communicationStyles: optionalList(body, 'communicationStyles'),
        confidenceLevel: optionalText(body, 'confidenceLevel'),
      };
    }
    case 'educator': {
      const result: AdminProfileDetailsInput = { kind: 'educator' };
      if (body.details !== undefined) {
        if (!body.details || typeof body.details !== 'object') fail('Invalid details');
        const details = body.details as Body;
        const subjects = optionalList(details, 'subjects');
        if (!subjects?.length) fail('Select at least one subject');
        result.details = {
          headline: optionalText(details, 'headline'),
          subjects,
          gradeLevels: parseGradeEntries(details.gradeLevels),
          featuredVideoIntroUrl: optionalText(details, 'featuredVideoIntroUrl'),
          education: optionalText(details, 'education'),
          experienceYears: optionalInteger(details, 'experienceYears', 0, 80),
          certifications: optionalList(details, 'certifications') ?? [],
          ageGroups: optionalList(details, 'ageGroups') ?? [],
          curriculumTags: optionalList(details, 'curriculumTags') ?? [],
        };
      }
      if (body.availability !== undefined) {
        if (!body.availability || typeof body.availability !== 'object')
          fail('Invalid availability');
        const availability = body.availability as Body;
        const classTypes = optionalList(availability, 'classTypes') ?? [];
        if (classTypes.some((type) => !CLASS_TYPES.includes(type)))
          fail('Invalid classTypes');
        const weeklyCommitment = optionalInteger(availability, 'weeklyCommitment', 0, 40);
        if (weeklyCommitment == null) fail('Invalid weeklyCommitment');
        result.availability = {
          classTypes,
          weeklyCommitment,
          availability: parseDayAvailability(availability.availability, 'availability'),
        };
      }
      if (!result.details && !result.availability) fail('Nothing to update');
      return result;
    }
    case 'staff':
      return {
        kind: 'staff',
        jobTitle: optionalText(body, 'jobTitle'),
        department: optionalText(body, 'department'),
        specialties: optionalList(body, 'specialties'),
        weeklyAvailability:
          body.weeklyAvailability === undefined || body.weeklyAvailability === null
            ? (body.weeklyAvailability as null | undefined)
            : parseDayAvailability(body.weeklyAvailability, 'weeklyAvailability'),
      };
    default:
      fail('Unsupported profile kind');
  }
}

const CONTACT_CHANNELS = new Set(['email', 'sms', 'whatsapp']);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Validates the admin settings body: currency and/or contact channels. */
export function parseAdminUserSettings(input: unknown): AdminUserSettingsInput {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    fail('Invalid request');
  const body = input as Record<string, unknown>;
  const result: AdminUserSettingsInput = {};

  if (body.profileId !== undefined) {
    if (typeof body.profileId !== 'string' || !UUID_PATTERN.test(body.profileId))
      fail('Invalid profileId');
    result.profileId = body.profileId;
  }
  if (body.preferredCurrency !== undefined) {
    if (body.preferredCurrency !== null && typeof body.preferredCurrency !== 'string')
      fail('Invalid preferredCurrency');
    result.preferredCurrency = body.preferredCurrency as string | null;
  }
  if (body.preferredContactChannels !== undefined) {
    const channels = body.preferredContactChannels;
    if (
      !Array.isArray(channels) ||
      channels.some(
        (channel) => typeof channel !== 'string' || !CONTACT_CHANNELS.has(channel),
      )
    )
      fail('Invalid preferredContactChannels');
    result.preferredContactChannels = [
      ...new Set(
        channels as NonNullable<AdminUserSettingsInput['preferredContactChannels']>,
      ),
    ];
  }
  if (
    result.preferredCurrency === undefined &&
    result.preferredContactChannels === undefined
  )
    fail('Nothing to update');
  return result;
}
