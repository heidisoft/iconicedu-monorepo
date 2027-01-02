/**
 * ADR-035: one family pricing rule per level, with three methods. It is
 * stored as the existing setting kinds, and the screens only see this shape:
 *
 * - `fixed_rate`: families pay `amount` minor units an hour (a `*_family_price`);
 * - `plus_amount`: tutor pay plus `amount` minor units a lesson (a fixed `*_margin`);
 * - `plus_percent`: tutor pay plus `amount` basis points of it (a percentage `*_margin`).
 */
export type FamilyPricingMethod = 'fixed_rate' | 'plus_amount' | 'plus_percent';

export const FAMILY_PRICING_METHODS: readonly FamilyPricingMethod[] = [
  'fixed_rate',
  'plus_amount',
  'plus_percent',
];

export interface FamilyPricingRuleVM {
  method: FamilyPricingMethod;
  amount: number;
  effectiveFrom: string;
}

/** A rule, or a tutor override removed from a date (`none`). */
export interface FamilyPricingRuleChangeVM {
  method: FamilyPricingMethod | 'none';
  amount: number;
  effectiveFrom: string;
}

/** A level's rule in force (null when it has none) and its next change. */
export interface FamilyPricingRuleVersionsVM {
  current: FamilyPricingRuleVM | null;
  upcoming: FamilyPricingRuleChangeVM | null;
}

/**
 * Staff publish a level's rule. At a tutor level, `none` removes the override
 * so the subject or academy rule applies again.
 */
export interface PublishFamilyPricingRulePayload {
  subjectId?: string;
  currency: string;
  method: FamilyPricingMethod | 'none';
  /** Minor units for `fixed_rate` and `plus_amount`, basis points for `plus_percent`; 0 for `none`. */
  amount: number;
  effectiveFrom: string;
  reason: string;
}

/** The pricing setting a rule is read from: a family price, or a margin with its unit. */
export interface FamilyPricingSettingLike {
  kind: string;
  amount: number;
  marginUnit?: string | null;
  effectiveFrom: string;
}

export const isFamilyPriceKind = (kind: string) => kind.endsWith('_family_price');

/** A stored setting as a rule; a family price of 0 is a removed override. */
export function familyPricingRuleOf(
  setting: FamilyPricingSettingLike,
): FamilyPricingRuleChangeVM {
  const { amount, effectiveFrom } = setting;
  if (isFamilyPriceKind(setting.kind))
    return { method: amount === 0 ? 'none' : 'fixed_rate', amount, effectiveFrom };
  return {
    method: setting.marginUnit === 'percentage' ? 'plus_percent' : 'plus_amount',
    amount,
    effectiveFrom,
  };
}

/**
 * One level's rule in force on `asOf` and its next change. `settings` are that
 * level's family prices and margins, oldest first (by start, then creation),
 * so the newer of the two wins, as when lessons are priced.
 */
export function familyPricingVersions(
  settings: readonly FamilyPricingSettingLike[],
  asOf: string,
): FamilyPricingRuleVersionsVM {
  const rules = settings.map(familyPricingRuleOf);
  const started = rules.filter((rule) => rule.effectiveFrom <= asOf);
  const latest = started[started.length - 1];
  return {
    current: latest && latest.method !== 'none' ? (latest as FamilyPricingRuleVM) : null,
    upcoming: rules.find((rule) => rule.effectiveFrom > asOf) ?? null,
  };
}

const major = (minor: number) => (minor / 100).toFixed(2);
const percent = (basisPoints: number) => `${Number((basisPoints / 100).toFixed(2))}%`;

/** The method's name, for staff. Never shown to families or tutors. */
export function familyPricingMethodLabel(method: FamilyPricingMethod, currency: string) {
  return method === 'fixed_rate'
    ? `Fixed rate per hour (${currency})`
    : method === 'plus_amount'
      ? `Tutor rate + fixed amount per lesson (${currency})`
      : 'Tutor rate + percentage';
}

/**
 * "USD 25.00 an hour", "Tutor rate + USD 5.00 a lesson" or "Tutor rate + 20%".
 * Pass the app's money formatter to format amounts in the currency's style.
 */
export function describeFamilyPricingRule(
  rule: Pick<FamilyPricingRuleChangeVM, 'method' | 'amount'>,
  currency: string,
  money: (minor: number) => string = (minor) => `${currency} ${major(minor)}`,
) {
  switch (rule.method) {
    case 'fixed_rate':
      return `${money(rule.amount)} an hour`;
    case 'plus_amount':
      return `Tutor rate + ${money(rule.amount)} a lesson`;
    case 'plus_percent':
      return `Tutor rate + ${percent(rule.amount)}`;
    default:
      return 'Override removed';
  }
}

/**
 * What a family pays for a one-hour lesson under a rule, before discounts and
 * tax, for a tutor paid `tutorHourlyMinor` in the same currency. Used for the
 * worked example beside each rule; checkout prices with the API's resolver.
 */
export function familyHourlyMinor(
  rule: Pick<FamilyPricingRuleVM, 'method' | 'amount'>,
  tutorHourlyMinor: number,
) {
  switch (rule.method) {
    case 'fixed_rate':
      return rule.amount;
    case 'plus_amount':
      return tutorHourlyMinor + rule.amount;
    case 'plus_percent':
      return tutorHourlyMinor + Math.round((tutorHourlyMinor * rule.amount) / 10_000);
  }
}
