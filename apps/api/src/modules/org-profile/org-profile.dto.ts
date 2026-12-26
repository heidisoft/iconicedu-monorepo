import { BadRequestException } from '@nestjs/common';
import type { OrgProfileInput } from '@iconicedu/shared-types';

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function optionalText(body: Record<string, unknown>, key: string, max: number) {
  const value = body[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new BadRequestException(`${key} must be text`);
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > max)
    throw new BadRequestException(`${key} must be at most ${max} characters`);
  return trimmed;
}

function isTimeZone(value: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Checks the General settings form; the database enforces the same rules. */
export function parseOrgProfileInput(raw: unknown): OrgProfileInput {
  if (!raw || typeof raw !== 'object') throw new BadRequestException('Body required');
  const body = raw as Record<string, unknown>;

  const name = optionalText(body, 'name', 120);
  if (!name) throw new BadRequestException('Name is required');

  const contactEmail = optionalText(body, 'contactEmail', 254);
  if (contactEmail && !EMAIL.test(contactEmail))
    throw new BadRequestException('Enter a valid contact email');

  const contactPhone = optionalText(body, 'contactPhone', 40);
  if (contactPhone && contactPhone.length < 3)
    throw new BadRequestException('Enter a valid phone number');

  let websiteUrl = optionalText(body, 'websiteUrl', 300);
  if (websiteUrl) {
    if (!/^https?:\/\//i.test(websiteUrl)) websiteUrl = `https://${websiteUrl}`;
    try {
      new URL(websiteUrl);
    } catch {
      throw new BadRequestException('Enter a valid website address');
    }
  }

  const timezone = optionalText(body, 'timezone', 64);
  if (timezone && !isTimeZone(timezone))
    throw new BadRequestException('Choose a timezone from the list');

  return {
    name,
    contactEmail,
    contactPhone,
    websiteUrl,
    address: optionalText(body, 'address', 500),
    timezone,
  };
}
