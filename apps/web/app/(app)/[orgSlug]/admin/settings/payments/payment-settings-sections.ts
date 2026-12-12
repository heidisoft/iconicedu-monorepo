import { BookOpen, Coins, Palette, Percent, Receipt, Scale } from 'lucide-react';

export const BILLING_SECTIONS = [
  { id: 'billing', label: 'Billing rules', icon: Scale },
  { id: 'offerings', label: 'Class offerings', icon: BookOpen },
  { id: 'rates', label: 'Rates and margins', icon: Coins },
  { id: 'discounts', label: 'Discounts', icon: Percent },
  { id: 'tax', label: 'Tax', icon: Receipt },
  { id: 'receipts', label: 'Receipts and branding', icon: Palette },
] as const;

export type BillingSection = (typeof BILLING_SECTIONS)[number]['id'];
export type PaymentSettingsSection = 'methods' | BillingSection | 'audit';

export function paymentSettingsPath(base: string, section: PaymentSettingsSection) {
  return section === 'methods' ? base : `${base}/${section}`;
}
