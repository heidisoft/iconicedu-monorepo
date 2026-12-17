import { BadRequestException } from '@nestjs/common';
import { AUTOPAY_CONSENT_TEXT } from '@iconicedu/shared-types';

/**
 * The autopay consent a guardian accepted, or null when none was sent. Only the
 * exact wording shown in the apps counts, so the stored consent always says what
 * the family agreed to.
 */
export function acceptedAutopayConsent(text: string | undefined): string | null {
  const consent = text?.trim();
  if (!consent) return null;
  if (consent !== AUTOPAY_CONSENT_TEXT)
    throw new BadRequestException({
      code: 'autopay_consent_changed',
      message: 'The automatic payment terms have changed. Refresh and accept them again.',
    });
  return consent;
}
