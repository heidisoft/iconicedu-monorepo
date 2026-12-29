import { ForbiddenException } from '@nestjs/common';
import { readStudentMoney } from './classroom-money';
import { Prisma } from '@prisma/client';
import { loadOrgAccess, requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { BillingPricingService } from './billing-pricing.service';
import {
  approveTutorRateWithAudit,
  declineTutorRateWithAudit,
} from './tutor-rate-approval';
import { fakeBillingAuditWriter } from '../../../test/billing-audit';

jest.mock('./classroom-money', () => ({
  ...jest.requireActual('./classroom-money'),
  readStudentMoney: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/auth/org-access');
// A check on one tutor goes through the role check here; teams are tested live.
jest.mock('@iconicedu/api/lib/auth/team-access', () => ({
  requireOrgPermissionOn: (authUserId: string, orgId: string, permission: string) =>
    jest
      .requireMock('@iconicedu/api/lib/auth/org-access')
      .requireOrgPermission(authUserId, orgId, permission),
  requireOrgPermissionScope: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/supabase/service');
jest.mock('./tutor-rate-approval', () => ({
  ...jest.requireActual('./tutor-rate-approval'),
  approveTutorRateWithAudit: jest.fn(),
  declineTutorRateWithAudit: jest.fn(),
}));
jest.mock('./tutor-rate-notices');

describe('BillingPricingService', () => {
  const query = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn(),
  };
  const findMany = jest.fn();
  const findTutorTerms = jest.fn();
  const findOfferings = jest.fn();
  const findRateBounds = jest.fn();
  const tx = {
    $queryRaw: jest.fn(),
    tutoringPricingSetting: { create: jest.fn() },
    tutorPayCurrency: { findFirst: jest.fn().mockResolvedValue(null) },
    tutoringRateBound: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: findRateBounds,
    },
    orgBillingSetting: { findFirst: jest.fn().mockResolvedValue(null) },
    auditEvent: fakeBillingAuditWriter(jest.fn()),
    tutorBookingTerm: { create: jest.fn() },
    tutoringClassOffering: { findFirst: jest.fn().mockResolvedValue(null) },
  };
  const queryTutor = jest.fn();
  const findAuditEvents = jest.fn();
  const prisma = {
    $queryRaw: queryTutor,
    auditEvent: { findMany: findAuditEvents },
    tutoringPricingSetting: { findMany, findFirst: jest.fn().mockResolvedValue(null) },
    tutorPayCurrency: { findFirst: jest.fn().mockResolvedValue(null) },
    tutoringRateBound: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: findRateBounds,
    },
    orgBillingSetting: { findFirst: jest.fn().mockResolvedValue(null) },
    familyCurrencySetting: { findMany: jest.fn().mockResolvedValue([]) },
    tutorPayRequest: { findFirst: jest.fn().mockResolvedValue(null) },
    tutorBookingTerm: { findMany: findTutorTerms },
    tutoringClassOffering: {
      findMany: findOfferings,
      findFirst: jest.fn().mockResolvedValue(null),
    },
    $transaction: jest.fn((callback) => callback(tx)),
  } as unknown as PrismaService;
  const service = new BillingPricingService(prisma);

  beforeEach(() => {
    jest.clearAllMocks();
    findMany.mockResolvedValue([]);
    findTutorTerms.mockResolvedValue([]);
    findRateBounds.mockResolvedValue([]);
    findOfferings.mockResolvedValue([
      {
        subjectId: null,
        defaultPaymentOption: 'lesson_credit',
        introductoryOffer: 'none',
        effectiveFrom: new Date('2026-01-01'),
      },
    ]);
    tx.tutoringRateBound.findFirst.mockResolvedValue(null);
    jest
      .mocked(requireOrgPermission)
      .mockResolvedValue({ accountId: 'staff-account' } as never);
    jest.mocked(createSupabaseServiceClient).mockReturnValue({
      from: jest.fn().mockReturnValue(query),
    } as unknown as ReturnType<typeof createSupabaseServiceClient>);
  });

  it('lists a tutor’s rates and passes tenant, tutor and currency to the query', async () => {
    const subjects = [
      {
        subjectId: 'math',
        subject: 'Math',
        defaultRate: { amountMinor: 4000, effectiveFrom: '2026-12-01' },
        currentRate: null,
        upcomingRate: null,
        pendingRate: { amountMinor: 4500, effectiveFrom: '2027-01-01' },
        bookingTerms: {
          paymentOption: 'lesson_credit',
          introductoryOffer: 'none',
          effectiveFrom: '2026-01-01',
          inherited: true,
        },
        rateBounds: null,
      },
    ];
    queryTutor
      .mockResolvedValueOnce([{ id: 'tutor-a' }])
      .mockResolvedValueOnce(subjects)
      .mockResolvedValueOnce([]);
    await expect(
      service.listTutorRates('auth-user', 'org-a', 'tutor-a', 'USD', '2026-12-06'),
    ).resolves.toEqual({
      currency: 'USD',
      billingCurrency: 'USD',
      asOf: '2026-12-06',
      subjects: [{ ...subjects[0], defaultRateSource: 'subject' }],
      classrooms: [],
      bounds: null,
      upcomingPayCurrency: null,
      payRequest: null,
    });
    expect(queryTutor.mock.calls[1].slice(1)).toEqual(
      expect.arrayContaining(['tutor-a', 'org-a', 'USD']),
    );
  });

  it('publishes tutor-specific booking terms with an audit event', async () => {
    queryTutor.mockResolvedValueOnce([{ qualified: true }]);
    tx.tutorBookingTerm.create.mockResolvedValue({ id: 'terms-a' });
    await expect(
      service.publishTutorBookingTerms('auth-user', 'org-a', 'tutor-a', {
        subjectId: 'math',
        effectiveFrom: '2027-01-01',
        paymentOption: 'lesson_credit',
        introductoryOffer: 'none',
        reason: 'Tutor agreement',
      }),
    ).resolves.toEqual({ id: 'terms-a' });
    expect(tx.tutorBookingTerm.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tutorProfileId: 'tutor-a',
        subjectId: 'math',
        paymentOption: 'lesson_credit',
        introductoryOffer: 'none',
      }),
      select: { id: true },
    });
    expect(tx.auditEvent.recorded).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'tutor_booking_terms_published',
        reason: 'Tutor agreement',
      }),
    });
  });

  it('publishes a first-week-free offer on pay-after terms', async () => {
    queryTutor.mockResolvedValueOnce([{ qualified: true }]);
    tx.tutorBookingTerm.create.mockResolvedValue({ id: 'terms-b' });
    await expect(
      service.publishTutorBookingTerms('auth-user', 'org-a', 'tutor-a', {
        subjectId: 'math',
        effectiveFrom: '2027-01-01',
        paymentOption: 'pay_after',
        introductoryOffer: 'first_week_free',
        reason: 'Start free',
      }),
    ).resolves.toEqual({ id: 'terms-b' });
    expect(tx.tutorBookingTerm.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        paymentOption: 'pay_after',
        introductoryOffer: 'first_week_free',
      }),
      select: { id: true },
    });
  });

  const prices = {
    effectiveFrom: '2027-01-01',
    reason: 'Agreed with the tutor and the family',
  };

  it('needs an amount to change before writing a class price', async () => {
    query.maybeSingle.mockResolvedValue({
      data: { account_id: 'staff-account' },
      error: null,
    });
    await expect(
      service.publishClassroomPrices('auth-user', 'org-a', 'class-a', prices),
    ).rejects.toThrow('Enter what the tutor is paid or the family pays');
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('rejects an unavailable classroom or a student outside it, and audits an agreed rate', async () => {
    query.maybeSingle.mockResolvedValue({
      data: { account_id: 'staff-account' },
      error: null,
    });
    tx.$queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ hasStudent: false }])
      .mockResolvedValueOnce([{ hasStudent: true }])
      .mockResolvedValue([]);
    tx.tutoringPricingSetting.create.mockResolvedValue({ id: 'rate-a' });
    const input = { ...prices, tutorPay: { currency: 'USD', amountMinor: 5000 } };
    await expect(
      service.publishClassroomPrices('auth-user', 'org-a', 'other-class', input),
    ).rejects.toThrow('Active classroom required');
    await expect(
      service.publishClassroomPrices('auth-user', 'org-a', 'class-a', {
        ...input,
        learnerProfileId: 'someone-else',
      }),
    ).rejects.toThrow('This student is not in the classroom');
    expect(tx.tutoringPricingSetting.create).not.toHaveBeenCalled();
    await expect(
      service.publishClassroomPrices('auth-user', 'org-a', 'class-a', input),
    ).resolves.toEqual({ ids: ['rate-a'] });
    expect(tx.auditEvent.recorded).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'classroom_pricing_override_published',
        afterValues: expect.objectContaining({
          classroomId: 'class-a',
          kind: 'classroom_rate',
          tutorAgreement: prices.reason,
        }),
      }),
    });
  });

  it('publishes a tenant margin and records its value in the audit log', async () => {
    query.maybeSingle.mockResolvedValue({
      data: { account_id: 'staff-account' },
      error: null,
    });
    tx.tutoringPricingSetting.create.mockResolvedValue({ id: 'default' });
    await expect(
      service.publishDefault('auth-user', 'org-a', {
        kind: 'organization_margin',
        marginUnit: 'fixed',
        currency: 'USD',
        amount: 500,
        effectiveFrom: '2026-12-12',
        reason: 'Pilot margin',
      }),
    ).resolves.toEqual({ id: 'default' });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.auditEvent.recorded).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orgId: 'org-a',
        targetId: 'default',
        action: 'pricing_default_published',
        afterValues: expect.objectContaining({ marginUnit: 'fixed', amount: 500 }),
      }),
    });
  });

  it('rejects a subject default when the subject is outside the tenant or inactive', async () => {
    query.maybeSingle.mockResolvedValue({
      data: { account_id: 'staff-account' },
      error: null,
    });
    tx.$queryRaw.mockResolvedValue([]);
    await expect(
      service.publishDefault('auth-user', 'org-a', {
        kind: 'subject_rate',
        subjectId: 'other-subject',
        currency: 'USD',
        amount: 4500,
        effectiveFrom: '2026-12-12',
        reason: 'Default rate',
      }),
    ).rejects.toThrow('Active subject required');
    expect(tx.tutoringPricingSetting.create).not.toHaveBeenCalled();
    expect(tx.auditEvent.recorded).not.toHaveBeenCalled();
  });

  it('denies staff without an explicit tenant billing grant', async () => {
    jest
      .mocked(requireOrgPermission)
      .mockRejectedValue(new ForbiddenException('Billing permission required'));
    await expect(service.listPending('auth-user', 'org-a')).rejects.toThrow(
      ForbiddenException,
    );
    await expect(
      service.approve('auth-user', 'org-a', 'rate', 'Reviewed'),
    ).rejects.toThrow(ForbiddenException);
    expect(findMany).not.toHaveBeenCalled();
    expect(approveTutorRateWithAudit).not.toHaveBeenCalled();
  });

  it('uses the authorized account as the audit actor and scopes pending rates', async () => {
    query.maybeSingle.mockResolvedValue({
      data: { account_id: 'staff-account' },
      error: null,
    });
    jest.mocked(approveTutorRateWithAudit).mockResolvedValue({ status: 'approved' });
    await expect(
      service.approve('auth-user', 'org-a', 'rate', 'Reviewed'),
    ).resolves.toEqual({ status: 'approved' });
    await service.listPending('auth-user', 'org-a');
    // Approving a rate is month-end work; the list needs only billing view.
    expect(requireOrgPermission).toHaveBeenCalledWith(
      'auth-user',
      'org-a',
      'billing.close',
    );
    expect(requireOrgPermission).toHaveBeenCalledWith(
      'auth-user',
      'org-a',
      'billing.view',
    );
    expect(approveTutorRateWithAudit).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({
        orgId: 'org-a',
        settingId: 'rate',
        staffActorId: 'staff-account',
        approvedAt: expect.any(Date),
      }),
    );
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          orgId: 'org-a',
          kind: { in: ['tutor_rate', 'tutor_classroom_rate'] },
          approvedAt: null,
          declinedAt: null,
        },
      }),
    );
  });

  it('returns the tenant bounds in force', async () => {
    queryTutor.mockResolvedValueOnce([{ id: 'tutor-a' }]).mockResolvedValueOnce([]);
    findRateBounds.mockResolvedValueOnce([
      {
        subjectId: 'math',
        effectiveFrom: new Date('2026-11-01T00:00:00Z'),
        minimum: 3000,
        maximum: 6000,
        allowTutorSubmission: true,
        requireStaffApproval: true,
      },
    ]);
    queryTutor.mockReset();
    queryTutor
      .mockResolvedValueOnce([{ id: 'tutor-a' }])
      .mockResolvedValueOnce([
        {
          subjectId: 'math',
          subject: 'Math',
          defaultRate: null,
          currentRate: null,
          upcomingRate: null,
          pendingRate: null,
        },
      ])
      .mockResolvedValueOnce([]);
    const result = await service.listTutorRates(
      'auth-user',
      'org-a',
      'tutor-a',
      'USD',
      '2026-12-06',
    );
    expect(result.bounds).toEqual({
      effectiveFrom: '2026-11-01',
      minimumMinor: 3000,
      maximumMinor: 6000,
      allowTutorSubmission: true,
      requireStaffApproval: true,
    });
    expect(findRateBounds).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ orgId: 'org-a', currency: 'USD' }),
      }),
    );
  });

  it('gives each subject its own policy', async () => {
    const rates = { defaultRate: null, currentRate: null, upcomingRate: null };
    queryTutor
      .mockResolvedValueOnce([{ id: 'tutor-a' }])
      .mockResolvedValueOnce([
        { subjectId: 'math', subject: 'Math', ...rates },
        { subjectId: 'art', subject: 'Art', ...rates },
      ])
      .mockResolvedValueOnce([]);
    const range = {
      effectiveFrom: new Date('2026-11-01T00:00:00Z'),
      minimum: 3000,
      maximum: 6000,
      requireStaffApproval: true,
    };
    findRateBounds.mockResolvedValueOnce([
      { ...range, subjectId: 'math', allowTutorSubmission: false },
      { ...range, subjectId: 'art', allowTutorSubmission: true },
    ]);
    const { subjects } = await service.listTutorRates(
      'auth-user',
      'org-a',
      'tutor-a',
      'USD',
      '2026-12-06',
    );
    expect(subjects.map((row) => row.rateBounds?.allowTutorSubmission)).toEqual([
      false,
      true,
    ]);
  });

  it('declines a rate as the authorized staff member', async () => {
    jest.mocked(declineTutorRateWithAudit).mockResolvedValue({ status: 'declined' });
    await expect(
      service.decline('auth-user', 'org-a', 'rate-1', 'Too high'),
    ).resolves.toEqual({ status: 'declined' });
    expect(requireOrgPermission).toHaveBeenCalledWith(
      'auth-user',
      'org-a',
      'billing.close',
    );
    expect(declineTutorRateWithAudit).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({
        orgId: 'org-a',
        settingId: 'rate-1',
        staffActorId: 'staff-account',
        reason: 'Too high',
      }),
    );
  });

  it('names the tutor and subject on each pending rate', async () => {
    query.maybeSingle.mockResolvedValue({
      data: { account_id: 'staff-account' },
      error: null,
    });
    findMany.mockResolvedValueOnce([
      {
        id: 'rate-1',
        subjectId: 'math',
        tutorProfileId: 'tutor-1',
        currency: 'USD',
        effectiveFrom: new Date('2027-01-01T00:00:00Z'),
        amount: 4500,
        createdAt: new Date('2026-12-06T10:00:00Z'),
      },
    ]);
    queryTutor.mockResolvedValueOnce([
      { kind: 'subject', id: 'math', name: 'Math' },
      { kind: 'tutor', id: 'tutor-1', name: 'Sam Tutor' },
    ]);
    await expect(service.listPending('auth-user', 'org-a')).resolves.toEqual([
      {
        id: 'rate-1',
        subjectId: 'math',
        subject: 'Math',
        tutorProfileId: 'tutor-1',
        tutorDisplayName: 'Sam Tutor',
        classroomId: null,
        classroom: null,
        currency: 'USD',
        effectiveFrom: '2027-01-01',
        amountMinor: 4500,
        createdAt: '2026-12-06T10:00:00.000Z',
      },
    ]);
    expect(queryTutor.mock.calls[0].slice(1)).toEqual(
      expect.arrayContaining(['org-a', ['math'], ['tutor-1']]),
    );
  });

  it('uses the organization billing currency when none is named', async () => {
    queryTutor
      .mockResolvedValueOnce([{ id: 'tutor-a' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    (prisma.orgBillingSetting.findFirst as jest.Mock).mockResolvedValueOnce({
      currency: 'LKR',
    });
    const result = await service.listTutorRates(
      'auth-user',
      'org-a',
      'tutor-a',
      undefined,
      '2026-12-06',
    );
    expect(result.currency).toBe('LKR');
    queryTutor.mockResolvedValueOnce([{ id: 'tutor-a' }]);
    await expect(
      service.listTutorRates('auth-user', 'org-a', 'tutor-a', undefined, '2026-12-06'),
    ).rejects.toThrow('Billing is not set up');
  });

  describe('tutor classroom rates', () => {
    it('lists the classrooms the tutor teaches with their rates', async () => {
      const classrooms = [
        {
          classroomId: 'class-a',
          classroom: 'Ava · Maths',
          learnerDisplayName: 'Ava',
          subjectId: 'math',
          subject: 'Math',
          inBilling: true,
          academyRate: null,
          currentRate: { amountMinor: 5000, effectiveFrom: '2026-12-01' },
          upcomingRate: null,
          pendingRate: null,
        },
      ];
      queryTutor
        .mockResolvedValueOnce([{ id: 'tutor-a' }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ ...classrooms[0], taughtSubjectId: 'physics' }]);
      const range = {
        effectiveFrom: new Date('2026-11-01T00:00:00Z'),
        maximum: 6000,
        allowTutorSubmission: true,
        requireStaffApproval: false,
      };
      findRateBounds.mockResolvedValueOnce([
        { ...range, subjectId: 'math', minimum: 1000 },
        { ...range, subjectId: 'physics', minimum: 3000 },
      ]);
      const result = await service.listTutorRates(
        'auth-user',
        'org-a',
        'tutor-a',
        'USD',
        '2026-12-06',
      );
      // The class moved to physics: its policy applies, over the booked subject's.
      expect(result.classrooms).toEqual([
        {
          ...classrooms[0],
          rateBounds: {
            effectiveFrom: '2026-11-01',
            minimumMinor: 3000,
            maximumMinor: 6000,
            allowTutorSubmission: true,
            requireStaffApproval: false,
          },
        },
      ]);
      const [strings, ...values] = queryTutor.mock.calls[2];
      expect(Prisma.sql(strings, ...values).values).toEqual(
        expect.arrayContaining(['org-a', 'tutor-a', 'USD']),
      );
    });
  });

  describe("staff view of a tutor's rates", () => {
    beforeEach(() => {
      query.maybeSingle.mockResolvedValue({
        data: { account_id: 'staff-account' },
        error: null,
      });
    });

    it("returns the tutor's subject and classroom rates", async () => {
      queryTutor
        .mockResolvedValueOnce([{ id: 'tutor-a' }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      const result = await service.listTutorRates(
        'auth-user',
        'org-a',
        'tutor-a',
        'USD',
        '2026-12-06',
      );
      expect(result).toMatchObject({
        currency: 'USD',
        subjects: [],
        classrooms: [],
        payRequest: null,
      });
      const [strings, ...values] = queryTutor.mock.calls[2];
      expect(Prisma.sql(strings, ...values).values).toEqual(
        expect.arrayContaining(['org-a', 'tutor-a']),
      );
    });

    it('refuses a profile that is not a tutor in this organization', async () => {
      queryTutor.mockResolvedValueOnce([]);
      await expect(
        service.listTutorRates('auth-user', 'org-a', 'someone', 'USD', '2026-12-06'),
      ).rejects.toThrow('Tutor not found');
      expect(queryTutor).toHaveBeenCalledTimes(1);
    });

    it('needs billing staff', async () => {
      query.maybeSingle.mockResolvedValue({ data: null, error: null });
      jest
        .mocked(requireOrgPermission)
        .mockRejectedValueOnce(new ForbiddenException('Billing permission required'));
      await expect(
        service.listTutorRates('auth-user', 'org-a', 'tutor-a', 'USD', '2026-12-06'),
      ).rejects.toThrow(ForbiddenException);
      expect(queryTutor).not.toHaveBeenCalled();
    });
  });

  describe('family pricing rules (ADR-035)', () => {
    const rule = {
      currency: 'USD',
      effectiveFrom: '2027-01-01',
      reason: 'New pricing',
    };

    beforeEach(() => {
      query.maybeSingle.mockResolvedValue({
        data: { account_id: 'staff-account' },
        error: null,
      });
    });

    it('stores an academy or subject rule as a default, and never removes one', async () => {
      const publish = jest
        .spyOn(service, 'publishDefault')
        .mockResolvedValue({ id: 'default' } as never);
      await service.publishFamilyPricing('auth', 'org-a', {
        ...rule,
        method: 'plus_percent',
        amount: 2000,
      });
      await service.publishFamilyPricing('auth', 'org-a', {
        ...rule,
        subjectId: 'math',
        method: 'fixed_rate',
        amount: 3000,
      });
      expect(publish.mock.calls.map((call) => call[2])).toEqual([
        { ...rule, amount: 2000, kind: 'organization_margin', marginUnit: 'percentage' },
        { ...rule, subjectId: 'math', amount: 3000, kind: 'subject_family_price' },
      ]);
      await expect(
        service.publishFamilyPricing('auth', 'org-a', {
          ...rule,
          method: 'none',
          amount: 0,
        }),
      ).rejects.toThrow('Only a tutor override can be removed');
      publish.mockRestore();
    });
  });

  describe("staff view of one classroom's billing", () => {
    const classroomRow = {
      priceable: true,
      isGroup: false,
      tutorProfileId: 'tutor-a',
      tutorName: 'Ana',
    };
    const studentRow = {
      learnerProfileId: 'mia',
      enrollmentId: 'enrollment-a',
      enrollmentStatus: 'active',
      familyId: 'family-a',
      familyName: 'Rivera family',
      learnerName: 'Mia',
      subject: 'Maths',
      paymentOption: 'pay_after',
      upcomingPaymentOption: { option: 'lesson_credit', effectiveFrom: '2027-01-01' },
      billingStartDate: '2026-12-01',
      subjectId: 'maths',
      billingCurrency: 'USD',
      baseMinutes: 60,
    };
    const roomRates = {
      classroomId: 'room-a',
      classroom: 'Mia · Maths',
      learnerDisplayName: 'Mia',
      subjectId: 'maths',
      subject: 'Maths',
      inBilling: true,
      academyRate: { amountMinor: 4000, effectiveFrom: '2026-12-01' },
      currentRate: null,
      upcomingRate: null,
      pendingRate: null,
    };
    const tutorPricing = {
      currency: 'USD',
      billingCurrency: 'USD',
      asOf: '2026-12-20',
      subjects: [
        {
          subjectId: 'maths',
          subject: 'Maths',
          defaultRate: { amountMinor: 3000, effectiveFrom: '2026-01-01' },
          currentRate: { amountMinor: 3500, effectiveFrom: '2026-06-01' },
          upcomingRate: null,
          pendingRate: null,
          bookingTerms: null,
          hourlyPrice: {
            familyMinor: 5000,
            tutorPayMinor: 3500,
            marginMinor: 1500,
            source: 'organization',
          },
        },
      ],
      classrooms: [
        { ...roomRates, classroomId: 'room-b', classroom: 'Other' },
        roomRates,
      ],
    };

    let showsFamilyPrices = true;

    beforeEach(() => {
      showsFamilyPrices = true;
      findAuditEvents.mockResolvedValue([]);
      jest
        .spyOn(service as never, 'readTutorPricing')
        .mockResolvedValue(tutorPricing as never);
      jest
        .spyOn(service, 'seesClassFamilyPrices')
        .mockImplementation(async () => showsFamilyPrices);
      jest.mocked(readStudentMoney).mockResolvedValue({
        gradeId: 'grade_6',
        billingCurrency: 'AUD',
        agreedHourlyMinor: 7500,
        usualHourlyMinor: 8000,
        usualRequest: null,
        hourlyPrice: {
          familyMinor: 7500,
          tutorPayMinor: 5300,
          marginMinor: 2200,
          source: 'agreed_family_price',
          paySource: 'classroom',
          payCurrency: 'USD',
          tutorPayLocalMinor: 4000,
        },
      });
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it("shows the enrollment and this classroom's entry in its tutor's rates", async () => {
      queryTutor
        .mockResolvedValueOnce([classroomRow])
        .mockResolvedValueOnce([studentRow])
        .mockResolvedValue([]);
      const result = await service.getClassroomBilling(
        'auth-user',
        'org-a',
        'room-a',
        '2026-12-20',
      );
      expect(result).toMatchObject({
        classroomId: 'room-a',
        priceable: true,
        group: false,
        baseMinutes: 60,
        students: [
          {
            learnerProfileId: 'mia',
            enrollment: {
              id: 'enrollment-a',
              familyName: 'Rivera family',
              paymentOption: 'pay_after',
              upcomingPaymentOption: {
                option: 'lesson_credit',
                effectiveFrom: '2027-01-01',
              },
              billingStartDate: '2026-12-01',
            },
            billingCurrency: 'AUD',
            tutorPay: { current: null, upcoming: null },
            tutorHourly: { amountMinor: 4000, source: 'classroom' },
            agreedHourlyMinor: 7500,
            usualHourlyMinor: 8000,
          },
        ],
        familyPrices: [{ currency: 'AUD', price: { current: null, upcoming: null } }],
        tutor: { profileId: 'tutor-a', name: 'Ana' },
        rateCurrency: 'USD',
        billingCurrency: 'USD',
        rates: { classroomId: 'room-a', academyRate: { amountMinor: 4000 } },
        subjectRate: { amountMinor: 3500 },
        history: [],
      });
      const [strings, ...values] = queryTutor.mock.calls[0];
      expect(Prisma.sql(strings, ...values).values).toEqual(
        expect.arrayContaining(['org-a', 'room-a']),
      );
    });

    it('leaves every family price out for a reader without a staff profile (ADR-043 §9)', async () => {
      showsFamilyPrices = false;
      queryTutor
        .mockResolvedValueOnce([classroomRow])
        .mockResolvedValueOnce([studentRow])
        .mockResolvedValue([]);
      const result = await service.getClassroomBilling(
        'auth-user',
        'org-a',
        'room-a',
        '2026-12-20',
      );
      expect(result.showsFamilyPrices).toBe(false);
      expect(result.students[0]?.tutorHourly?.amountMinor).toBe(4000);
      const sent = JSON.stringify(result);
      for (const hidden of ['7500', '8000', '2200', 'familyPrice"', 'familyPrices"'])
        expect(sent).not.toContain(hidden);
    });

    it('lists audited changes for the classroom with who made them', async () => {
      queryTutor
        .mockResolvedValueOnce([classroomRow])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ accountId: 'staff-account', name: 'Sam' }]);
      findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'setting-a' }]);
      findAuditEvents.mockResolvedValueOnce([
        {
          id: 'event-a',
          orgId: 'org-a',
          action: 'billing.classroom_pricing_override_published',
          occurredAt: new Date('2026-12-19T10:00:00Z'),
          actorKind: 'account',
          actorRole: 'staff',
          actorAccountId: 'staff-account',
          targetId: 'setting-a',
          reason: 'Agreed with family',
          details: { requestSource: 'billing-api' },
          beforeValues: {},
          afterValues: {
            classroomId: 'room-a',
            kind: 'classroom_family_price',
            currency: 'USD',
            amount: 4800,
            effectiveFrom: '2027-01-05',
            requestedFrom: '2026-12-21',
            tutorAgreement: null,
          },
        },
      ]);
      const result = await service.getClassroomBilling(
        'auth-user',
        'org-a',
        'room-a',
        '2026-12-20',
      );
      expect(result.history).toEqual([
        {
          id: 'event-a',
          action: 'classroom_pricing_override_published',
          createdAt: '2026-12-19T10:00:00.000Z',
          actorKind: 'staff',
          actorName: 'Sam',
          reason: 'Agreed with family',
          kind: 'classroom_family_price',
          currency: 'USD',
          amountMinor: 4800,
          marginUnit: null,
          effectiveFrom: '2027-01-05',
          requestedFrom: '2026-12-21',
          tutorAgreement: null,
          learnerName: null,
        },
      ]);
      expect(findAuditEvents).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            orgId: 'org-a',
            action: { startsWith: 'billing.' },
            OR: [
              { targetId: { in: ['setting-a'] } },
              { afterValues: { path: ['classroomId'], equals: 'room-a' } },
            ],
          },
        }),
      );
    });

    it('has no prices for a classroom without a tutor', async () => {
      queryTutor
        .mockResolvedValueOnce([
          { ...classroomRow, tutorProfileId: null, tutorName: null },
        ])
        .mockResolvedValueOnce([]);
      const result = await service.getClassroomBilling(
        'auth-user',
        'org-a',
        'room-a',
        '2026-12-20',
      );
      expect(result).toMatchObject({
        students: [],
        tutor: null,
        rates: null,
        rateCurrency: null,
      });
    });

    it('refuses a classroom outside this organization', async () => {
      queryTutor.mockResolvedValueOnce([]);
      await expect(
        service.getClassroomBilling('auth-user', 'org-a', 'room-x', '2026-12-20'),
      ).rejects.toThrow('Classroom not found');
    });

    it('needs billing staff', async () => {
      jest
        .mocked(requireOrgPermission)
        .mockRejectedValueOnce(new ForbiddenException('Billing permission required'));
      await expect(
        service.getClassroomBilling('auth-user', 'org-a', 'room-a', '2026-12-20'),
      ).rejects.toThrow(ForbiddenException);
      expect(queryTutor).not.toHaveBeenCalled();
    });
  });
});
