import { BadRequestException } from '@nestjs/common';
import { workspaceSlugError, type CreateWorkspaceInput } from '@iconicedu/shared-types';
import { isCurrencyCode } from '@iconicedu/utils';
import { parseOrgProfileInput } from '@iconicedu/api/modules/org-profile/org-profile.dto';

const trimmed = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/** Checks the Create workspace form: the General settings rules, and what it adds. */
export function parseCreateWorkspaceInput(raw: unknown): CreateWorkspaceInput {
  const { contactEmail, timezone, ...details } = parseOrgProfileInput(raw);
  const body = raw as Record<string, unknown>;

  const slug = trimmed(body.slug).toLowerCase();
  const slugError = workspaceSlugError(slug);
  if (slugError) throw new BadRequestException(slugError);
  if (!timezone) throw new BadRequestException('Choose a timezone');
  const currency = trimmed(body.currency).toUpperCase();
  if (!isCurrencyCode(currency)) throw new BadRequestException('Choose a currency');
  if (!contactEmail) throw new BadRequestException('Enter a contact email');

  return { ...details, slug, contactEmail, timezone, currency };
}
