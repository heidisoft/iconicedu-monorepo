import { Injectable } from '@nestjs/common';
import type { PaymentProviderAdapter } from './payment-provider';

/**
 * Bank transfer, cash and phone payments. Families see the organization's
 * instructions; billing staff record each payment when it arrives. Nothing is
 * charged automatically and nothing confirms without staff, so lesson-credit
 * bookings paid this way wait for staff, and pay-after bookings work as usual.
 */
@Injectable()
export class ManualPaymentProvider implements PaymentProviderAdapter {
  readonly kind = 'manual' as const;
  readonly capabilities = {
    onlineCheckout: false,
    savedPaymentMethods: false,
    automaticCharges: false,
    providerRefunds: false,
  };

  isAvailable() {
    return true;
  }

  canLinkExistingAccount() {
    return false;
  }
}

export const MAX_PAYMENT_INSTRUCTIONS_LENGTH = 2000;
