import { draftTotalsOf, refreshDraftLessonLines } from './draft-bill-refresh';

describe('draftTotalsOf', () => {
  it('voids a draft with no lines, but keeps one that comes to nothing', () => {
    expect(draftTotalsOf([])).toEqual({ action: 'void' });
    expect(draftTotalsOf([4500, -4500])).toMatchObject({
      kind: 'lessons_bill',
      totalDueMinor: 0,
    });
  });

  it('bills the sum, or becomes a credit note with nothing due', () => {
    expect(draftTotalsOf([4500, 3000, -500])).toEqual({
      action: 'update',
      kind: 'lessons_bill',
      subtotalMinor: 7000,
      totalDueMinor: 7000,
    });
    expect(draftTotalsOf([1000, -4500])).toEqual({
      action: 'update',
      kind: 'credit_note',
      subtotalMinor: -3500,
      totalDueMinor: 0,
    });
  });
});

describe('refreshDraftLessonLines', () => {
  const stale = {
    lineId: 'line-1',
    documentId: 'draft-1',
    billingAccountId: 'account-1',
    generationKey: 'bill:2037-12',
    description: 'Maths',
    learnerProfileId: 'learner-1',
    classroomId: 'space-1',
    periodMonth: new Date('2037-12-01') as Date | null,
  };
  const charge = {
    id: 'charge-2',
    version: 2,
    billingAccountId: 'account-1',
    outcome: 'billable',
    paymentOption: 'pay_after',
    amountMinor: 5000,
  };

  function refresh({
    lines = [stale],
    change = {},
    target,
    amounts = {},
  }: {
    lines?: (typeof stale)[];
    change?: Partial<typeof charge>;
    target?: { id: string; generationKey: string };
    /** What each draft's lines come to once the changed line is dealt with. */
    amounts?: Record<string, number[]>;
  }) {
    const tx = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce(lines)
        .mockResolvedValue(target ? [target] : []),
      billingDocumentLine: {
        delete: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn(async ({ where }: { where: { documentId: string } }) =>
          (amounts[where.documentId] ?? []).map((amount) => ({
            amountMinor: BigInt(amount),
          })),
        ),
      },
      billingDocument: { update: jest.fn() },
    };
    const results = refreshDraftLessonLines(tx as never, {
      orgId: 'org',
      enrollmentId: 'enrollment-1',
      occurrenceKey: new Date('2037-12-02T14:00:00Z'),
      charge: { ...charge, ...change },
    });
    return { tx, results };
  }

  it('does nothing when no draft has the lesson', async () => {
    const { tx, results } = refresh({ lines: [] });
    await expect(results).resolves.toEqual([]);
    expect(tx.billingDocument.update).not.toHaveBeenCalled();
  });

  it('replaces the line with the new charge and totals the draft again', async () => {
    const { tx, results } = refresh({ amounts: { 'draft-1': [5000, 4500] } });
    await expect(results).resolves.toEqual([
      { documentId: 'draft-1', action: 'replaced' },
    ]);
    expect(tx.billingDocumentLine.delete).toHaveBeenCalledWith({
      where: { id: 'line-1' },
    });
    expect(tx.billingDocumentLine.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        documentId: 'draft-1',
        lessonChargeId: 'charge-2',
        amountMinor: 5000n,
      }),
    });
    expect(tx.billingDocument.update).toHaveBeenCalledWith({
      where: { id: 'draft-1' },
      data: {
        kind: 'lessons_bill',
        subtotalMinor: 9500n,
        creditAppliedMinor: 0n,
        totalDueMinor: 9500n,
      },
    });
  });

  it.each([
    ['is no longer billable', { outcome: 'waived' }],
    ['is paid from credit', { paymentOption: 'lesson_credit' }],
    ['is free', { amountMinor: 0 }],
  ])('only removes the line when the lesson %s', async (_case, change) => {
    const { tx, results } = refresh({ change, amounts: { 'draft-1': [4500] } });
    await expect(results).resolves.toEqual([
      { documentId: 'draft-1', action: 'removed' },
    ]);
    expect(tx.billingDocumentLine.create).not.toHaveBeenCalled();
  });

  it('voids an emptied draft and frees its key for the next bill', async () => {
    const { tx, results } = refresh({ change: { outcome: 'waived' } });
    await expect(results).resolves.toEqual([{ documentId: 'draft-1', action: 'voided' }]);
    expect(tx.billingDocument.update).toHaveBeenCalledWith({
      where: { id: 'draft-1' },
      data: expect.objectContaining({
        status: 'void',
        generationKey: 'bill:2037-12#void:draft-1',
      }),
    });
  });

  it('moves the lesson to the new family’s open draft for the month', async () => {
    const { tx, results } = refresh({
      change: { billingAccountId: 'account-2' },
      target: { id: 'draft-2', generationKey: 'bill-2:2037-12' },
      amounts: { 'draft-1': [4500], 'draft-2': [5000] },
    });
    await expect(results).resolves.toEqual([
      { documentId: 'draft-1', action: 'removed' },
      { documentId: 'draft-2', action: 'moved' },
    ]);
    expect(tx.billingDocumentLine.create).toHaveBeenCalledTimes(1);
    expect(tx.billingDocumentLine.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ documentId: 'draft-2' }),
    });
  });

  it('leaves the lesson for the new family’s next bill when it has no draft', async () => {
    const { tx, results } = refresh({
      change: { billingAccountId: 'account-2' },
      amounts: { 'draft-1': [4500] },
    });
    await expect(results).resolves.toEqual([
      { documentId: 'draft-1', action: 'removed' },
    ]);
    expect(tx.billingDocumentLine.create).not.toHaveBeenCalled();
  });
});
