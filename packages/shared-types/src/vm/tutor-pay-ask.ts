import type { CountryCode } from '../shared/grades';
import { describeGrades, GRADE_RANGE_PRESETS, gradesBetween } from './grade-ranges';
import type {
  SubmitTutorPayRequestPayload,
  TutorPayLinePayload,
  TutorPayOptionsVM,
} from './tutor-pricing';

/**
 * ADR-043 §2: what sign-up asks a tutor about pay, on web and mobile: a currency, one rate
 * for everything, and different rates by subject or grade if they want them.
 */
export interface PayLineDraft {
  key: string;
  subject: string;
  /** A `value` from `gradeChoices`. */
  grades: string;
  rate: string;
}

export interface PayAskDraft {
  currency: string;
  rate: string;
  lines: readonly PayLineDraft[];
}

export interface GradeChoice {
  value: string;
  label: string;
  /** Null for every grade. */
  gradeIds: string[] | null;
}

/** Every grade, the usual ranges, then each grade the tutor teaches. */
export function gradeChoices(
  gradeIds: readonly string[],
  country: CountryCode = 'global',
): GradeChoice[] {
  return [
    { value: 'all', label: 'All grades', gradeIds: null },
    ...GRADE_RANGE_PRESETS.map(({ label, from, to }) => ({
      value: label,
      label,
      gradeIds: gradesBetween(from, to) as string[],
    })),
    ...gradeIds.map((gradeId) => ({
      value: gradeId,
      label: describeGrades([gradeId], country),
      gradeIds: [gradeId],
    })),
  ];
}

const rangeOf = (options: TutorPayOptionsVM | null | undefined, currency: string) =>
  options?.ranges.find((range) => range.currency === currency);

/** The academy's range for a currency, in words; null until it is known. */
export function payRangeText(
  options: TutorPayOptionsVM | null | undefined,
  currency: string,
  money: (amountMinor: number, currency: string) => string,
): string | null {
  if (!options || !currency) return null;
  const range = rangeOf(options, currency);
  return range
    ? `The academy pays ${money(range.minimumMinor, currency)} to ${money(range.maximumMinor, currency)} an hour.`
    : `The academy has no range in ${currency} yet. Enter your rate and they’ll review it.`;
}

/** What to send, or what is wrong with it. The server checks each subject's own range too. */
export function buildPayRequest(
  draft: PayAskDraft,
  context: {
    options: TutorPayOptionsVM | null | undefined;
    choices: readonly GradeChoice[];
    toMinor: (value: string, currency: string) => number | null;
    money: (amountMinor: number, currency: string) => string;
  },
): { payRequest: SubmitTutorPayRequestPayload } | { error: string } {
  const { currency } = draft;
  const hourlyRateMinor = currency ? context.toMinor(draft.rate, currency) : null;
  if (!hourlyRateMinor)
    return { error: 'Choose the currency you are paid in and enter your hourly rate.' };
  const lines: TutorPayLinePayload[] = [];
  const seen = new Set<string>();
  for (const line of draft.lines) {
    const rate = context.toMinor(line.rate, currency);
    if (!rate)
      return { error: `Enter an hourly rate for ${line.subject}, or remove it.` };
    const gradeIds =
      context.choices.find((choice) => choice.value === line.grades)?.gradeIds ?? null;
    for (const grade of gradeIds ?? ['']) {
      const key = `${line.subject}|${grade}`;
      if (seen.has(key))
        return { error: `${line.subject} has two rates for the same grade.` };
      seen.add(key);
    }
    lines.push({ subject: line.subject, gradeIds, hourlyRateMinor: rate });
  }
  const range = rangeOf(context.options, currency);
  // A subject can have a range of its own, so only the general rate is checked here.
  if (
    range &&
    (hourlyRateMinor < range.minimumMinor || hourlyRateMinor > range.maximumMinor)
  )
    return {
      error: `${payRangeText(context.options, currency, context.money)} Enter a rate in that range.`,
    };
  return {
    payRequest: { currency, hourlyRateMinor, ...(lines.length ? { lines } : {}) },
  };
}
