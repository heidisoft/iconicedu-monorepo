import type { CheckoutStartVM, CheckoutUi } from './payment-providers';

/**
 * ADR-033: gifts from families to tutors. The family pays the gift plus a
 * processing fee on the academy's Stripe; the tutor receives the whole gift
 * with their next payout, and answers the card with a thank-you note.
 */

export const GIFT_CARD_DESIGNS = [
  'thank_you',
  'festive',
  'new_year',
  'lantern',
  'flowers',
  'stars',
] as const;
export type GiftCardDesign = (typeof GIFT_CARD_DESIGNS)[number];

export type TutorGiftStatus = 'open' | 'paid' | 'failed' | 'expired';

/** A time of year the academy invites families to send a gift. */
export interface GiftMomentVM {
  id: string;
  title: string;
  prompt: string | null;
  /** Local dates (YYYY-MM-DD), inclusive. */
  startsOn: string;
  endsOn: string;
}

export interface GiftSettingsVM {
  enabled: boolean;
  currency: string;
  presetAmountsMinor: number[];
  minAmountMinor: number;
  maxAmountMinor: number;
  /** The fee the family adds: `round(gift × basisPoints / 10000) + fixed`. */
  feeBasisPoints: number;
  feeFixedMinor: number;
}

/** A tutor a family may send a gift to: one who teaches one of their children. */
export interface GiftableTutorVM {
  tutorProfileId: string;
  displayName: string;
  avatarUrl: string | null;
  /** The family's children this tutor teaches, so the card can be from one of them. */
  learners: Array<{ profileId: string; displayName: string }>;
  /** Classrooms they share, for context ("English with Ms Barbara"). */
  classroomTitles: string[];
}

/** What a guardian sees before sending a gift. */
export interface GiftOptionsVM {
  settings: GiftSettingsVM;
  /** Today's moment, if the academy set one. */
  moment: GiftMomentVM | null;
  tutors: GiftableTutorVM[];
}

export interface SendTutorGiftPayload {
  tutorProfileId: string;
  /** The child the card is from; omit for a card from the parent. */
  learnerProfileId?: string;
  giftMinor: number;
  cardDesign: GiftCardDesign;
  message?: string;
  /** Unique per attempt, so a double click sends one gift. */
  operationKey: string;
  ui?: CheckoutUi;
  /** Where the family returns after paying on Stripe's own page. */
  returnUrl?: string;
}

export interface SendTutorGiftResultVM {
  giftId: string;
  giftMinor: number;
  feeMinor: number;
  totalMinor: number;
  currency: string;
  checkout: CheckoutStartVM;
}

/** One gift, as the family, the tutor or staff see it. */
export interface TutorGiftVM {
  id: string;
  status: TutorGiftStatus;
  currency: string;
  giftMinor: number;
  /** Family and staff only; the tutor sees the gift, not the fee. */
  feeMinor: number | null;
  cardDesign: GiftCardDesign;
  message: string | null;
  /** Who the card is from: the child when named, else the parent. */
  fromName: string;
  /** The parent who paid; staff and the family only. */
  giverName: string | null;
  tutorProfileId: string;
  tutorName: string;
  momentTitle: string | null;
  createdAt: string;
  paidAt: string | null;
  thankYouNote: string | null;
  thankedAt: string | null;
  /** When the academy paid it to the tutor. */
  passedOnAt: string | null;
}

export interface ThankTutorGiftPayload {
  note: string;
}

/** Staff: what the academy owes each tutor in gifts, and every gift. */
export interface GiftsToPassOnVM {
  currency: string;
  tutors: Array<{
    tutorProfileId: string;
    tutorName: string;
    owedMinor: number;
    giftCount: number;
  }>;
  gifts: TutorGiftVM[];
}

export interface MarkGiftsPassedOnPayload {
  giftIds: string[];
  /** The payout the gifts went out with, when staff recorded one. */
  payoutId?: string;
  note?: string;
}

export interface UpdateGiftSettingsPayload {
  enabled: boolean;
  presetAmountsMinor: number[];
  minAmountMinor: number;
  maxAmountMinor: number;
  feeBasisPoints: number;
  feeFixedMinor: number;
}

export interface SaveGiftMomentPayload {
  title: string;
  prompt?: string;
  startsOn: string;
  endsOn: string;
}

export interface GiftAdminVM {
  settings: GiftSettingsVM;
  moments: GiftMomentVM[];
}
