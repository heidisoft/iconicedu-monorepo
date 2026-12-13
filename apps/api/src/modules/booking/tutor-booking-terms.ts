import type { PrismaClient, TutoringClassOffering } from '@prisma/client';
import type {
  TutoringIntroductoryOffer,
  TutoringPaymentOption,
} from '@iconicedu/shared-types';

type TermsReader = Pick<PrismaClient, 'tutorBookingTerm'>;

export type ResolvedTutorBookingTerms = {
  paymentOption: TutoringPaymentOption;
  trialEnabled: boolean;
  trialPriceMinor: number | null;
  introductoryOffer: TutoringIntroductoryOffer;
  effectiveFrom: Date;
  inherited: boolean;
};

function inheritedTerms(offering: TutoringClassOffering): ResolvedTutorBookingTerms {
  return {
    paymentOption: offering.defaultPaymentOption as TutoringPaymentOption,
    trialEnabled: offering.trialEnabled,
    trialPriceMinor:
      offering.trialPriceMinor === null ? null : Number(offering.trialPriceMinor),
    introductoryOffer: offering.introductoryOffer as TutoringIntroductoryOffer,
    effectiveFrom: offering.effectiveFrom,
    inherited: true,
  };
}

/** Resolves tutor + subject terms, falling back to the effective class offering. */
export async function readTutorBookingTerms(
  reader: TermsReader,
  input: {
    orgId: string;
    tutorProfileId: string;
    subjectId: string;
    onDate: Date;
    offering: TutoringClassOffering;
  },
): Promise<ResolvedTutorBookingTerms> {
  const term = await reader.tutorBookingTerm.findFirst({
    where: {
      orgId: input.orgId,
      tutorProfileId: input.tutorProfileId,
      subjectId: input.subjectId,
      effectiveFrom: { lte: input.onDate },
    },
    orderBy: { effectiveFrom: 'desc' },
  });
  if (!term) return inheritedTerms(input.offering);
  return {
    paymentOption: term.paymentOption as TutoringPaymentOption,
    trialEnabled: term.trialEnabled,
    trialPriceMinor: term.trialPriceMinor === null ? null : Number(term.trialPriceMinor),
    introductoryOffer: term.introductoryOffer as TutoringIntroductoryOffer,
    effectiveFrom: term.effectiveFrom,
    inherited: false,
  };
}

/** Batch form used by slot search to avoid one query per available tutor. */
export async function readTutorBookingTermsForTutors(
  reader: TermsReader,
  input: {
    orgId: string;
    tutorProfileIds: string[];
    subjectId: string;
    onDate: Date;
    offering: TutoringClassOffering;
  },
) {
  const rows = await reader.tutorBookingTerm.findMany({
    where: {
      orgId: input.orgId,
      tutorProfileId: { in: input.tutorProfileIds },
      subjectId: input.subjectId,
      effectiveFrom: { lte: input.onDate },
    },
    orderBy: { effectiveFrom: 'desc' },
  });
  const latest = new Map<string, ResolvedTutorBookingTerms>();
  for (const row of rows) {
    if (latest.has(row.tutorProfileId)) continue;
    latest.set(row.tutorProfileId, {
      paymentOption: row.paymentOption as TutoringPaymentOption,
      trialEnabled: row.trialEnabled,
      trialPriceMinor: row.trialPriceMinor === null ? null : Number(row.trialPriceMinor),
      introductoryOffer: row.introductoryOffer as TutoringIntroductoryOffer,
      effectiveFrom: row.effectiveFrom,
      inherited: false,
    });
  }
  const fallback = inheritedTerms(input.offering);
  return new Map(
    input.tutorProfileIds.map((id) => [id, latest.get(id) ?? fallback] as const),
  );
}
