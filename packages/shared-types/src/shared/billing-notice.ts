/**
 * What billing and pay pages say while they are new, shared so web and mobile agree.
 * Remove this file and its two components once billing is no longer experimental.
 */
export const EXPERIMENTAL_BILLING_TITLE = 'Billing is still experimental';

export const EXPERIMENTAL_BILLING_NOTICE = {
  family:
    'Please check the amounts before you pay, and tell your academy if something looks wrong.',
  tutor:
    'Your earnings here may still change. Tell your academy if something looks wrong.',
  staff: 'Check the amounts before you send a bill or pay a tutor.',
} as const;

export type ExperimentalBillingAudience = keyof typeof EXPERIMENTAL_BILLING_NOTICE;
