export const BILLING_SECTIONS = [
  { id: 'billing', label: 'Billing rules' },
  { id: 'offerings', label: 'Class offerings' },
  { id: 'rates', label: 'Rates and margins' },
  { id: 'discounts', label: 'Discounts' },
  { id: 'tax', label: 'Tax' },
  { id: 'receipts', label: 'Receipts and branding' },
] as const;

export type BillingSection = (typeof BILLING_SECTIONS)[number]['id'];
