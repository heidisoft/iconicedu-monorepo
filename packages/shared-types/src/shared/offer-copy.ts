import type { FamilyOffersVM, MonthlyOfferProgressVM } from '../vm/family-billing';
import type {
  ExtraLessonOptionsVM,
  ExtraLessonResultVM,
  FamilySkipPreviewVM,
} from '../vm/lesson-changes';
import type {
  AppliedOfferVM,
  BookingOptionsVM,
  NextOfferVM,
} from '../vm/tutoring-booking';

/**
 * What families read about automatic offers (ADR-023, ADR-024), shared so web
 * and mobile say the same thing.
 */

/** Basis points as a percentage: 1000 → "10%", 250 → "2.5%". */
export function offerPercent(basisPoints: number) {
  return `${Number((basisPoints / 100).toFixed(2))}%`;
}

/** The bonus on a top-up, rounded half up to a minor unit, as the API pays it. */
export function topUpBonusMinor(amountMinor: number, basisPoints: number) {
  return Math.floor((amountMinor * basisPoints + 5_000) / 10_000);
}

type OfferShown = Pick<AppliedOfferVM, 'label' | 'basisPoints'>;

export const OFFER_COPY = {
  /** One automatic offer already in the lesson prices. */
  applied: (offer: OfferShown) =>
    `${offer.label}: ${offerPercent(offer.basisPoints)} off each lesson`,
  appliedNote: 'Already taken off the prices above.',
  /** The line above the times when slots include offers. */
  pricesInclude: (offers: readonly OfferShown[]) =>
    `Prices include ${offers
      .map((offer) => `${offer.label} (${offerPercent(offer.basisPoints)} off)`)
      .join(' and ')}.`,
  /** The saving one more weekly class reaches. */
  next: (offer: Pick<NextOfferVM, 'classesNeeded' | 'basisPoints' | 'label'>) => ({
    title: `Add ${
      offer.classesNeeded === 1
        ? 'one more weekly class'
        : `${offer.classesNeeded} more weekly classes`
    } and save ${offerPercent(offer.basisPoints)}`,
    detail: `${offer.label} applies to every weekly class this child takes, in any subject.`,
  }),
  family: (offer: NonNullable<BookingOptionsVM['familyOffer']>) =>
    `Families with ${offer.minChildren} or more children in classes save ${offerPercent(offer.basisPoints)}`,
  /** Cancel dialog: cancelling drops this month below the monthly saving. */
  monthlyWarning: (offer: NonNullable<FamilySkipPreviewVM['monthlyOffer']>) =>
    `Cancelling leaves ${offer.expectedAfter} of the ${offer.minCount} lessons needed this month for ${offer.label} (${offerPercent(offer.basisPoints)} back as credit). Moving the lesson keeps it.`,
  monthlyNote: 'Lessons the family cancels do not count. Moving a lesson keeps it.',
  /** Booking an extra lesson: what it does for this month's saving. */
  extraLessonMonthly: (offer: {
    label: string;
    basisPoints: number;
    minCount: number;
    expected: number;
  }) => {
    const after = offer.expected + 1;
    const percent = offerPercent(offer.basisPoints);
    if (offer.expected >= offer.minCount)
      return `Already on track for ${offer.label}: ${percent} of this month’s lessons comes back as credit.`;
    if (after >= offer.minCount)
      return `This lesson reaches ${offer.minCount} this month, so ${percent} of the month comes back as credit (${offer.label}).`;
    return `${after} of the ${offer.minCount} lessons needed this month for ${offer.label} (${percent} back as credit).`;
  },
  /** What the family reads once an extra lesson is booked (ADR-025). */
  extraLessonBooked: (result: ExtraLessonResultVM, money: (minor: number) => string) => {
    if (result.paymentOption === 'pay_after')
      return 'Extra lesson booked. It is billed with this month’s lessons.';
    if (result.reservedMinor > 0)
      return `Extra lesson booked. ${money(result.reservedMinor)} of your credit is set aside for it.`;
    return `Extra lesson booked. Your credit doesn’t cover it yet, so we’ll ask you to add ${money(result.toPayMinor)} before the lesson.`;
  },
  /** Why no extra lesson can be booked right now. */
  extraLessonUnavailable: {
    not_active: 'Extra lessons can be booked while the class is running.',
    no_tutor_hours: 'The tutor has no open hours to book right now.',
    paused: 'Lessons are paused for the next four weeks, so there are no times to book.',
    group_class:
      'This is a group class, so the academy adds extra lessons for everyone. Message them to ask.',
  } satisfies Record<NonNullable<ExtraLessonOptionsVM['unavailable']>, string>,
  /** How one child stands against this month's monthly saving. */
  monthlyProgress: (row: MonthlyOfferProgressVM) => {
    const name = row.learnerName ?? 'Your child';
    const percent = offerPercent(row.basisPoints);
    if (row.expected >= row.minCount)
      return `${name} is on track for ${row.expected} lessons this month. ${percent} of this month’s lessons comes back as credit after the month ends.`;
    const more = row.minCount - row.expected;
    return `${name} has ${row.expected} of ${row.minCount} lessons this month. ${more} more ${more === 1 ? 'lesson' : 'lessons'} this month gets ${percent} of the month back as credit.`;
  },
  /** The top-up bonus line under the amount. */
  topUpBonus: (
    bonus: NonNullable<FamilyOffersVM['topUpBonus']>,
    amountMinor: number | null,
    money: (minor: number) => string,
  ) => {
    const percent = offerPercent(bonus.basisPoints);
    if (bonus.usedThisMonth)
      return `You have had this month’s ${bonus.label.toLowerCase()}. Top up next month to get ${percent} extra again.`;
    if (amountMinor !== null && amountMinor >= bonus.minAmountMinor)
      return `${bonus.label}: you get ${money(topUpBonusMinor(amountMinor, bonus.basisPoints))} extra credit with this top-up.`;
    return `${bonus.label}: add ${money(bonus.minAmountMinor)} or more to get ${percent} extra credit, once a month.`;
  },
} as const;
