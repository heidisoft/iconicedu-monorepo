import type { AutomaticOfferPayload } from '@iconicedu/shared-types';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { AutomaticOffersService } from './automatic-offers.service';
import {
  nextOfferForBooking,
  offersByDate,
  readOfferContext,
  type OfferDb,
} from './automatic-offers.reader';
import { requireBillingStaff } from './require-billing-staff';

jest.mock('./require-billing-staff');

const offer: AutomaticOfferPayload = {
  offerType: 'weekly_plan',
  scope: 'tutor_subject',
  subjectId: '11111111-1111-4111-8111-111111111111',
  tutorProfileId: '22222222-2222-4222-8222-222222222222',
  enabled: true,
  minCount: 2,
  basisPoints: 1000,
  label: ' Two-class saving ',
  effectiveFrom: '2027-01-01',
  reason: 'Spring promotion',
};

describe('AutomaticOffersService', () => {
  const tx = {
    $queryRaw: jest.fn(),
    tutoringAutomaticOffer: { create: jest.fn() },
    tutoringOfferCombinationRule: { create: jest.fn() },
    billingAuditEvent: { create: jest.fn() },
  };
  const service = new AutomaticOffersService({
    $transaction: jest.fn((run: (inner: typeof tx) => unknown) => run(tx)),
  } as unknown as PrismaService);

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(requireBillingStaff).mockResolvedValue('staff-a');
    tx.$queryRaw.mockResolvedValue([{ id: 'found' }]);
    tx.tutoringAutomaticOffer.create.mockResolvedValue({ id: 'offer-a' });
    tx.tutoringOfferCombinationRule.create.mockResolvedValue({ id: 'combo-a' });
  });

  it('publishes an offer for a tutor in a subject, with an audit event', async () => {
    await expect(service.publishOffer('user-a', 'org-a', offer)).resolves.toEqual({
      id: 'offer-a',
    });
    expect(requireBillingStaff).toHaveBeenCalledWith(
      'user-a',
      'org-a',
      'billing.settings',
    );
    expect(tx.tutoringAutomaticOffer.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orgId: 'org-a',
        scope: 'tutor_subject',
        classroomId: null,
        label: 'Two-class saving',
        createdByAccountId: 'staff-a',
        effectiveFrom: new Date('2027-01-01T00:00:00.000Z'),
      }),
      select: { id: true },
    });
    expect(tx.billingAuditEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'automatic_offer_published',
        targetId: 'offer-a',
        reason: 'Spring promotion',
      }),
    });
  });

  it('refuses ids the scope does not use, and missing ones it needs', async () => {
    await expect(
      service.publishOffer('user-a', 'org-a', { ...offer, scope: 'organization' }),
    ).rejects.toThrow('An academy-wide offer applies to everyone');
    await expect(
      service.publishOffer('user-a', 'org-a', {
        ...offer,
        scope: 'classroom',
        subjectId: undefined,
        tutorProfileId: undefined,
      }),
    ).rejects.toThrow('This scope needs classroomId and nothing else');
    expect(tx.tutoringAutomaticOffer.create).not.toHaveBeenCalled();
  });

  it('refuses a tutor from another organization', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'subject' }]).mockResolvedValueOnce([]);
    await expect(service.publishOffer('user-a', 'org-a', offer)).rejects.toThrow(
      'Tutor not found',
    );
  });

  it('publishes how offers combine', async () => {
    await service.publishCombination('user-a', 'org-a', {
      mode: 'add_up',
      capBasisPoints: 2000,
      effectiveFrom: '2027-01-01',
      reason: 'Let offers stack',
    });
    expect(tx.tutoringOfferCombinationRule.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ mode: 'add_up', capBasisPoints: 2000 }),
      select: { id: true },
    });
    expect(tx.billingAuditEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'offer_combination_published' }),
    });
  });
});

describe('automatic offers reader', () => {
  const offerRow = {
    id: 'offer-1',
    orgId: 'org-a',
    offerType: 'weekly_plan',
    scope: 'organization',
    subjectId: null,
    tutorProfileId: null,
    classroomId: null,
    enabled: true,
    minCount: 2,
    basisPoints: 1000,
    label: 'Weekly plan saving',
    effectiveFrom: new Date('2027-01-01T00:00:00Z'),
    createdByAccountId: 'staff-a',
    createdAt: new Date('2026-12-01T00:00:00Z'),
  };
  const db = {
    tutoringAutomaticOffer: { findMany: jest.fn() },
    tutoringOfferCombinationRule: { findMany: jest.fn().mockResolvedValue([]) },
    orgBillingSetting: {
      findFirst: jest.fn().mockResolvedValue({ rateChangeNoticeDays: 14 }),
    },
    $queryRaw: jest.fn().mockResolvedValue([
      {
        learnerProfileId: 'kid-a',
        billingFamilyId: 'family-1',
        billingStartDate: '2027-01-04',
        withdrawnFrom: null,
        withdrawnWithoutDate: false,
      },
    ]),
  };
  const request = {
    orgId: 'org-a',
    learnerProfileId: 'kid-a',
    billingFamilyId: 'family-1',
    lesson: { subjectId: 'math', tutorProfileId: 'ann' },
    settingsAsOf: new Date('2027-01-20T00:00:00Z'),
  };

  beforeEach(() => jest.clearAllMocks());

  it('reads nothing else when the academy has no offers', async () => {
    db.tutoringAutomaticOffer.findMany.mockResolvedValue([]);
    await expect(readOfferContext(db as unknown as OfferDb, request)).resolves.toBeNull();
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it('counts the class being booked from its first lesson', async () => {
    db.tutoringAutomaticOffer.findMany.mockResolvedValue([offerRow]);
    const context = await readOfferContext(db as unknown as OfferDb, request);
    expect(context?.graceDays).toBe(14);
    const booking = { ...request, newClassFrom: '2027-02-01' };
    const offers = offersByDate(context, booking, ['2027-01-25', '2027-02-01']);
    expect(offers.has('2027-01-25')).toBe(false);
    expect(offers.get('2027-02-01')?.applied).toEqual([
      { offerType: 'weekly_plan', label: 'Weekly plan saving', basisPoints: 1000 },
    ]);
    expect(nextOfferForBooking(context, booking)).toBeNull();
  });

  it('suggests one more class when this booking is the first', async () => {
    db.tutoringAutomaticOffer.findMany.mockResolvedValue([offerRow]);
    db.$queryRaw.mockResolvedValueOnce([]);
    const context = await readOfferContext(db as unknown as OfferDb, request);
    expect(
      nextOfferForBooking(context, { ...request, newClassFrom: '2027-02-01' }),
    ).toEqual(expect.objectContaining({ offerType: 'weekly_plan', classesNeeded: 1 }));
  });
});
