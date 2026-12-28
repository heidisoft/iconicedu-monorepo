import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { loadOrgAccess, requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { BillingPricingService } from './billing-pricing.service';
import {
  approveTutorRateWithAudit,
  declineTutorRateWithAudit,
} from './tutor-rate-approval';
import { notifyTutorRateSubmitted } from './tutor-rate-notices';
import { fakeBillingAuditWriter } from '../../../test/billing-audit';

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
    // Staff who set prices unless a test says otherwise (ADR-040 §3).
    jest.spyOn(service, 'seesFamilyPrices').mockResolvedValue(true);
    jest
      .mocked(requireOrgPermission)
      .mockResolvedValue({ accountId: 'staff-account' } as never);
    jest.mocked(createSupabaseServiceClient).mockReturnValue({
      from: jest.fn().mockReturnValue(query),
    } as unknown as ReturnType<typeof createSupabaseServiceClient>);
  });

  it('lists the signed-in tutor rates and passes tenant, identity, and currency to the query', async () => {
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
      .mockResolvedValueOnce([{ id: 'signed-in-tutor', account_id: 'tutor-account' }])
      .mockResolvedValueOnce(subjects)
      .mockResolvedValueOnce([]);
    await expect(
      service.listOwnRates('auth-tutor', 'org-a', 'USD', '2026-12-06'),
    ).resolves.toEqual({
      currency: 'USD',
      billingCurrency: 'USD',
      asOf: '2026-12-06',
      subjects: [{ ...subjects[0], defaultRateSource: 'subject' }],
      classrooms: [],
      bounds: null,
      payRequest: null,
    });
    expect(queryTutor.mock.calls[1].slice(1)).toEqual(
      expect.arrayContaining(['signed-in-tutor', 'org-a', 'USD']),
    );
  });

  it('does not query rates for an account without a tutor profile', async () => {
    queryTutor.mockResolvedValueOnce([]);
    await expect(
      service.listOwnRates('auth-tutor', 'org-a', 'USD', '2026-12-06'),
    ).rejects.toThrow('Active tutor account required');
    expect(queryTutor).toHaveBeenCalledTimes(1);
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

  it.each([false, true])(
    'derives the tutor identity and honors the approval policy (%s)',
    async (requireStaffApproval) => {
      queryTutor.mockResolvedValue([
        { id: 'signed-in-tutor', account_id: 'tutor-account' },
      ]);
      tx.$queryRaw.mockResolvedValue([{ qualified: true }]);
      tx.tutoringPricingSetting.create.mockResolvedValue({ id: 'rate-a' });
      tx.tutoringRateBound.findFirst.mockResolvedValue({
        minimum: 1000,
        maximum: 10000,
        allowTutorSubmission: true,
        requireStaffApproval,
      });
      await expect(
        service.submitAsTutor('auth-tutor', 'org-a', {
          subjectId: 'math',
          amount: 4500,
          effectiveFrom: '2027-01-01',
          currency: 'USD',
          reason: 'Rate update',
        }),
      ).resolves.toEqual({ id: 'rate-a' });
      expect(tx.tutoringPricingSetting.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            orgId: 'org-a',
            tutorProfileId: 'signed-in-tutor',
            approvedAt: requireStaffApproval ? null : expect.any(Date),
          }),
        }),
      );
      expect(tx.auditEvent.recorded).toHaveBeenCalledWith({
        data: expect.objectContaining({ actorKind: 'tutor', actorId: 'tutor-account' }),
      });
      // Staff are told only when the rate waits for them.
      expect(jest.mocked(notifyTutorRateSubmitted).mock.calls).toEqual(
        requireStaffApproval ? [[tx, 'org-a', 'rate-a', 'tutor-account']] : [],
      );
    },
  );

  it('requires a tenant opt-in for tutor self-service', async () => {
    queryTutor.mockResolvedValue([
      { id: 'signed-in-tutor', account_id: 'tutor-account' },
    ]);
    tx.$queryRaw.mockResolvedValue([{ qualified: true }]);
    await expect(
      service.submitAsTutor('auth-tutor', 'org-a', {
        subjectId: 'math',
        amount: 4500,
        effectiveFrom: '2027-01-01',
        currency: 'USD',
        reason: 'Rate update',
      }),
    ).rejects.toThrow('Tutor rate submission is disabled');
    expect(tx.tutoringPricingSetting.create).not.toHaveBeenCalled();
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
      .mockResolvedValueOnce([]);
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

  it.each([true, false])(
    'checks subject eligibility before submitting a rate (%s)',
    async (qualified) => {
      query.maybeSingle.mockResolvedValue({
        data: { account_id: 'staff-account' },
        error: null,
      });
      tx.$queryRaw.mockResolvedValue([{ qualified }]);
      tx.tutoringPricingSetting.create.mockResolvedValue({ id: 'new-rate' });
      const submission = service.submit('auth-user', 'org-a', {
        subjectId: 'math',
        tutorProfileId: 'tutor-a',
        effectiveFrom: '2026-12-12',
        currency: 'USD',
        amount: 4500,
        reason: 'Rate review',
      });
      if (!qualified) {
        await expect(submission).rejects.toThrow('Tutor is not qualified');
        expect(tx.tutoringPricingSetting.create).not.toHaveBeenCalled();
        expect(tx.auditEvent.recorded).not.toHaveBeenCalled();
        return;
      }
      await expect(submission).resolves.toEqual({ id: 'new-rate' });
      expect(tx.tutoringPricingSetting.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            orgId: 'org-a',
            kind: 'tutor_rate',
            amount: 4500,
            // Approval reviews tutor proposals; a staff-set rate applies at once.
            approvedAt: expect.any(Date),
          }),
        }),
      );
      expect(tx.auditEvent.recorded).toHaveBeenCalledWith({
        data: expect.objectContaining({
          actorId: 'staff-account',
          targetId: 'new-rate',
          action: 'tutor_rate_submitted',
        }),
      });
    },
  );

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

  it('returns the tenant bounds in force so tutors see what they may submit', async () => {
    queryTutor
      .mockResolvedValueOnce([{ id: 'signed-in-tutor', account_id: 'tutor-account' }])
      .mockResolvedValueOnce([]);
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
      .mockResolvedValueOnce([{ id: 'signed-in-tutor', account_id: 'tutor-account' }])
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
    const result = await service.listOwnRates('auth-tutor', 'org-a', 'USD', '2026-12-06');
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
      .mockResolvedValueOnce([{ id: 'signed-in-tutor', account_id: 'tutor-account' }])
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
    const { subjects } = await service.listOwnRates(
      'auth-tutor',
      'org-a',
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

  it('uses the organization billing currency when the tutor screen does not name one', async () => {
    queryTutor
      .mockResolvedValueOnce([{ id: 'signed-in-tutor', account_id: 'tutor-account' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    (prisma.orgBillingSetting.findFirst as jest.Mock).mockResolvedValueOnce({
      currency: 'LKR',
    });
    const result = await service.listOwnRates(
      'auth-tutor',
      'org-a',
      undefined,
      '2026-12-06',
    );
    expect(result.currency).toBe('LKR');
    queryTutor.mockResolvedValueOnce([
      { id: 'signed-in-tutor', account_id: 'tutor-account' },
    ]);
    await expect(
      service.listOwnRates('auth-tutor', 'org-a', undefined, '2026-12-06'),
    ).rejects.toThrow('Billing is not set up');
  });

  describe('tutor classroom rates', () => {
    const submission = {
      amount: 5200,
      effectiveFrom: '2999-01-01',
      currency: 'USD',
      reason: 'Classroom rate update',
    };
    const signInTutor = () =>
      queryTutor.mockResolvedValue([
        { id: 'signed-in-tutor', account_id: 'tutor-account' },
      ]);
    const bounds = (requireStaffApproval: boolean) =>
      tx.tutoringRateBound.findFirst.mockResolvedValue({
        minimum: 3000,
        maximum: 6000,
        allowTutorSubmission: true,
        requireStaffApproval,
      });

    beforeEach(() => {
      tx.tutoringPricingSetting.create.mockResolvedValue({ id: 'class-rate' });
    });

    it('refuses a backdated rate', async () => {
      signInTutor();
      await expect(
        service.submitClassroomRateAsTutor('auth-tutor', 'org-a', 'class-a', {
          ...submission,
          effectiveFrom: '2020-01-01',
        }),
      ).rejects.toThrow('cannot start in the past');
    });

    it('refuses a classroom the tutor does not teach now', async () => {
      signInTutor();
      bounds(true);
      tx.$queryRaw.mockResolvedValueOnce([]);
      await expect(
        service.submitClassroomRateAsTutor('auth-tutor', 'org-a', 'class-a', submission),
      ).rejects.toThrow('classrooms you teach');
      expect(tx.tutoringPricingSetting.create).not.toHaveBeenCalled();
    });

    it('follows the tenant opt-in for tutor submissions', async () => {
      signInTutor();
      tx.$queryRaw
        .mockResolvedValueOnce([{ id: 'class-a' }])
        .mockResolvedValueOnce([{ subjectId: 'math' }]);
      await expect(
        service.submitClassroomRateAsTutor('auth-tutor', 'org-a', 'class-a', submission),
      ).rejects.toThrow('Tutor rate submission is disabled');
    });

    it.each([true, false])(
      'records the rate for that tutor and classroom (staff approval required: %s)',
      async (requireStaffApproval) => {
        signInTutor();
        bounds(requireStaffApproval);
        tx.$queryRaw
          .mockResolvedValueOnce([{ id: 'class-a' }])
          .mockResolvedValueOnce([{ subjectId: 'math' }]);
        // Settled now without approval: no family is enrolled, so nobody needs notice.
        if (!requireStaffApproval) tx.$queryRaw.mockResolvedValueOnce([]);
        await expect(
          service.submitClassroomRateAsTutor(
            'auth-tutor',
            'org-a',
            'class-a',
            submission,
          ),
        ).resolves.toEqual({ id: 'class-rate', approved: !requireStaffApproval });
        expect(tx.tutoringPricingSetting.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            orgId: 'org-a',
            kind: 'tutor_classroom_rate',
            classroomId: 'class-a',
            tutorProfileId: 'signed-in-tutor',
            amount: 5200,
            approvedAt: requireStaffApproval ? null : expect.any(Date),
          }),
          select: { id: true },
        });
        expect(tx.auditEvent.recorded).toHaveBeenCalledWith({
          data: expect.objectContaining({
            actorKind: 'tutor',
            actorId: 'tutor-account',
            action: 'tutor_classroom_rate_submitted',
          }),
        });
        // The policy is the subject's, not only the old organization-wide one.
        expect(tx.tutoringRateBound.findFirst.mock.calls[0][0].where).toMatchObject({
          orgId: 'org-a',
          subjectId: 'math',
        });
        expect(jest.mocked(notifyTutorRateSubmitted).mock.calls).toEqual(
          requireStaffApproval ? [[tx, 'org-a', 'class-rate', 'tutor-account']] : [],
        );
      },
    );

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
        .mockResolvedValueOnce([{ id: 'signed-in-tutor', account_id: 'tutor-account' }])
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
      const result = await service.listOwnRates(
        'auth-tutor',
        'org-a',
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
        expect.arrayContaining(['org-a', 'signed-in-tutor', 'USD']),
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

    it('leaves family prices out for a reader who does not set prices (ADR-040 §3)', async () => {
      jest.mocked(service.seesFamilyPrices).mockResolvedValue(false);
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
      expect(result).not.toHaveProperty('familyPricing');
      expect(result).not.toHaveProperty('familyPricingInCurrencies');
      expect(result.upcomingPayCurrency).toBeNull();
      expect(findMany).not.toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ kind: expect.anything() }),
        }),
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

    it('stores a tutor rule as the kind that prices lessons', async () => {
      // The two private helpers that store a rule as a family price or a margin.
      const helpers = service as never as Record<
        'publishTutorFamilyPrice' | 'publishTutorMargin',
        (...args: unknown[]) => Promise<unknown>
      >;
      const price = jest
        .spyOn(helpers, 'publishTutorFamilyPrice')
        .mockResolvedValue({ id: 'price' });
      const margin = jest
        .spyOn(helpers, 'publishTutorMargin')
        .mockResolvedValue({ id: 'margin' });
      await service.publishTutorFamilyPricing('auth', 'org-a', 'tutor-a', {
        ...rule,
        method: 'fixed_rate',
        amount: 2500,
      });
      await service.publishTutorFamilyPricing('auth', 'org-a', 'tutor-a', {
        ...rule,
        subjectId: 'math',
        method: 'plus_amount',
        amount: 500,
      });
      await service.publishTutorFamilyPricing('auth', 'org-a', 'tutor-a', {
        ...rule,
        method: 'plus_percent',
        amount: 2000,
      });
      await service.publishTutorFamilyPricing('auth', 'org-a', 'tutor-a', {
        ...rule,
        subjectId: 'math',
        method: 'none',
        amount: 0,
      });
      expect(price.mock.calls.map((call) => call[3])).toEqual([
        { ...rule, amount: 2500 },
        { ...rule, subjectId: 'math', amount: 0 },
      ]);
      expect(margin.mock.calls.map((call) => call[3])).toEqual([
        { ...rule, subjectId: 'math', amount: 500, marginUnit: 'fixed' },
        { ...rule, amount: 2000, marginUnit: 'percentage' },
      ]);
      price.mockRestore();
      margin.mockRestore();
    });

    it('refuses a fixed rate of 0 and a removal with an amount', async () => {
      await expect(
        service.publishTutorFamilyPricing('auth', 'org-a', 'tutor-a', {
          ...rule,
          method: 'fixed_rate',
          amount: 0,
        }),
      ).rejects.toThrow('A fixed rate must be more than 0');
      await expect(
        service.publishTutorFamilyPricing('auth', 'org-a', 'tutor-a', {
          ...rule,
          method: 'none',
          amount: 100,
        }),
      ).rejects.toThrow('Removing an override takes no amount');
      expect(tx.tutoringPricingSetting.create).not.toHaveBeenCalled();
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

    it("gives staff the tutor's rule: the newer of a family price and a margin", async () => {
      findMany.mockImplementation(
        async ({ where }: { where: { kind?: { in?: string[] } } }) =>
          where.kind?.in?.includes('tutor_margin')
            ? [
                {
                  currency: 'USD',
                  kind: 'tutor_family_price',
                  subjectId: null,
                  amount: 3000,
                  marginUnit: null,
                  effectiveFrom: new Date('2026-10-01T00:00:00Z'),
                },
                {
                  currency: 'USD',
                  kind: 'tutor_margin',
                  subjectId: null,
                  amount: 2000,
                  marginUnit: 'percentage',
                  effectiveFrom: new Date('2026-11-01T00:00:00Z'),
                },
              ]
            : [],
      );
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
      expect(result.familyPricing).toEqual({
        current: { method: 'plus_percent', amount: 2000, effectiveFrom: '2026-11-01' },
        upcoming: null,
      });
    });

    it("gives staff the tutor's rules in each enabled family currency (phase 3b)", async () => {
      jest.mocked(prisma.familyCurrencySetting.findMany).mockResolvedValueOnce([
        { currency: 'AUD', enabled: true, roundingStepMinor: null },
        { currency: 'GBP', enabled: false, roundingStepMinor: null },
      ] as never);
      findMany.mockImplementation(
        async ({ where }: { where: { kind?: { in?: string[] }; currency?: unknown } }) =>
          where.kind?.in?.includes('tutor_margin')
            ? [
                {
                  currency: 'USD',
                  kind: 'tutor_margin',
                  subjectId: null,
                  amount: 2000,
                  marginUnit: 'percentage',
                  effectiveFrom: new Date('2026-11-01T00:00:00Z'),
                },
                {
                  currency: 'AUD',
                  kind: 'tutor_family_price',
                  subjectId: null,
                  amount: 5200,
                  marginUnit: null,
                  effectiveFrom: new Date('2026-11-15T00:00:00Z'),
                },
              ]
            : [],
      );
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
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ currency: { in: ['USD', 'AUD'] } }),
        }),
      );
      expect(result.familyPricing?.current).toMatchObject({ method: 'plus_percent' });
      expect(result.familyPricingInCurrencies).toEqual([
        {
          currency: 'AUD',
          familyPricing: {
            current: { method: 'fixed_rate', amount: 5200, effectiveFrom: '2026-11-15' },
            upcoming: null,
          },
          subjects: expect.any(Array),
        },
      ]);
    });

    it('never sends a tutor family prices, margins or the hourly split', async () => {
      findMany.mockResolvedValue([
        {
          kind: 'tutor_family_price',
          subjectId: null,
          amount: 3000,
          marginUnit: null,
          effectiveFrom: new Date('2026-10-01T00:00:00Z'),
        },
      ]);
      queryTutor
        .mockResolvedValueOnce([{ id: 'signed-in-tutor', account_id: 'tutor-account' }])
        .mockResolvedValueOnce([
          {
            subjectId: 'math',
            subject: 'Math',
            defaultRate: null,
            currentRate: { amountMinor: 2000, effectiveFrom: '2026-01-01' },
            upcomingRate: null,
            pendingRate: null,
          },
        ])
        .mockResolvedValueOnce([]);
      const result = await service.listOwnRates(
        'auth-tutor',
        'org-a',
        'USD',
        '2026-12-06',
      );
      const keys = JSON.stringify(result);
      for (const field of ['familyPrice', 'familyPricing', 'margin', 'hourlyPrice'])
        expect(keys).not.toContain(`"${field}"`);
      expect(result.subjects).toHaveLength(1);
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

    beforeEach(() => {
      findAuditEvents.mockResolvedValue([]);
      jest
        .spyOn(service as never, 'readTutorPricing')
        .mockResolvedValue(tutorPricing as never);
      jest
        .spyOn(service as never, 'withFamilyPrices')
        .mockImplementation(
          (async (_org: string, _tutor: string, pricing: unknown) => pricing) as never,
        );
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
              billingStartDate: '2026-12-01',
            },
            tutorPay: { current: null, upcoming: null },
          },
        ],
        tutor: { profileId: 'tutor-a', name: 'Ana' },
        rateCurrency: 'USD',
        billingCurrency: 'USD',
        rates: { classroomId: 'room-a', academyRate: { amountMinor: 4000 } },
        subjectRate: { amountMinor: 3500 },
        hourlyPrice: { familyMinor: 5000 },
        history: [],
      });
      const [strings, ...values] = queryTutor.mock.calls[0];
      expect(Prisma.sql(strings, ...values).values).toEqual(
        expect.arrayContaining(['org-a', 'room-a']),
      );
    });

    it('lists audited changes for the classroom with who made them', async () => {
      queryTutor
        .mockResolvedValueOnce([classroomRow])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ accountId: 'staff-account', name: 'Sam' }]);
      findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'setting-a' }]);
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

  describe('who sees family prices (ADR-040 §3)', () => {
    beforeEach(() => jest.mocked(service.seesFamilyPrices).mockRestore());

    it('needs billing.settings from the role', async () => {
      jest.mocked(loadOrgAccess).mockResolvedValue({
        accountId: 'acc',
        permissions: ['billing.view'],
        teamPermissions: ['billing.view'],
      } as never);
      expect(await service.seesFamilyPrices('auth', 'org-a')).toBe(false);
      expect(queryTutor).not.toHaveBeenCalled();
    });

    it('needs a staff profile, so a tutor with billing.settings sees none', async () => {
      jest.mocked(loadOrgAccess).mockResolvedValue({
        accountId: 'acc',
        permissions: ['billing.view', 'billing.settings'],
      } as never);
      queryTutor.mockResolvedValueOnce([]);
      expect(await service.seesFamilyPrices('auth', 'org-a')).toBe(false);
      queryTutor.mockResolvedValueOnce([{ id: 'staff-profile' }]);
      expect(await service.seesFamilyPrices('auth', 'org-a')).toBe(true);
      const [strings, ...values] = queryTutor.mock.calls[0];
      expect(Prisma.sql(strings, ...values).sql).toContain("kind = 'staff'");
      expect(Prisma.sql(strings, ...values).values).toEqual(['org-a', 'acc']);
    });
  });
});
