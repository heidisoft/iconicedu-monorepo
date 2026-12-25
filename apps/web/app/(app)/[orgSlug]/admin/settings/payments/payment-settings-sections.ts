import {
  BookOpen,
  Coins,
  CreditCard,
  Globe,
  Palette,
  Percent,
  Receipt,
  Scale,
} from 'lucide-react';

export const BILLING_SECTIONS = [
  { id: 'billing', label: 'Billing rules', icon: Scale },
  { id: 'offerings', label: 'Class offering', icon: BookOpen },
  { id: 'rates', label: 'Family pricing', icon: Coins },
  { id: 'discounts', label: 'Discounts', icon: Percent },
  { id: 'tax', label: 'Tax', icon: Receipt },
  // ADR-035: shown only while `enable-family-card-fee` is on for the organization.
  { id: 'card-fees', label: 'Card fees', icon: CreditCard },
  // ADR-035 phase 3: shown only while `enable-family-currencies` is on.
  { id: 'currencies', label: 'Currencies', icon: Globe },
  { id: 'receipts', label: 'Receipts and branding', icon: Palette },
] as const;

export type BillingSection = (typeof BILLING_SECTIONS)[number]['id'];
export type PaymentSettingsSection = 'methods' | BillingSection | 'audit';

export function paymentSettingsPath(base: string, section: PaymentSettingsSection) {
  return section === 'methods' ? base : `${base}/${section}`;
}
