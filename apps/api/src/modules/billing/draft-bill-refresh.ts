import type { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

export type DraftTotals =
  | { action: 'void' }
  | {
      action: 'update';
      kind: 'lessons_bill' | 'credit_note';
      subtotalMinor: number;
      totalDueMinor: number;
    };

/**
 * The totals of a draft lessons bill after its lines changed (TASK-015). A
 * draft with no lines left is voided so nothing empty is ever issued; one
 * whose adjustments outweigh its lessons becomes a credit note, as the
 * monthly planner would have made it. Credit is applied only on issue.
 */
export function draftTotalsOf(lineAmounts: readonly number[]): DraftTotals {
  if (!lineAmounts.length) return { action: 'void' };
  const subtotalMinor = lineAmounts.reduce((sum, amount) => sum + amount, 0);
  if (subtotalMinor < 0)
    return { action: 'update', kind: 'credit_note', subtotalMinor, totalDueMinor: 0 };
  return {
    action: 'update',
    kind: 'lessons_bill',
    subtotalMinor,
    totalDueMinor: subtotalMinor,
  };
}

export interface ChargeForDraft {
  id: string;
  version: number;
  billingAccountId: string;
  outcome: string;
  paymentOption: string;
  amountMinor: number;
}

/**
 * Brings draft lessons bills in line with a lesson's new charge version
 * (TASK-015). A draft line for an earlier version is replaced by one for the
 * new version when it is still a billable pay-after lesson on the same
 * account, and removed otherwise; the next bill for the right account picks
 * the lesson up. Issued bills are never touched: their lessons are corrected
 * by an adjustment line on the next bill. Runs in the charge's transaction.
 */
export async function refreshDraftLessonLines(
  tx: Tx,
  input: {
    orgId: string;
    enrollmentId: string;
    occurrenceKey: Date;
    charge: ChargeForDraft;
  },
): Promise<Array<{ documentId: string; action: 'replaced' | 'removed' | 'voided' }>> {
  const stale = await tx.$queryRaw<
    Array<{
      lineId: string;
      documentId: string;
      billingAccountId: string;
      generationKey: string;
      description: string;
      learnerProfileId: string | null;
      classroomId: string | null;
    }>
  >`
    select line.id as "lineId", document.id as "documentId",
           document.billing_account_id as "billingAccountId",
           document.generation_key as "generationKey", line.description,
           line.learner_profile_id as "learnerProfileId", line.classroom_id as "classroomId"
      from public.billing_document_lines line
      join public.billing_documents document on document.id = line.document_id
      join public.lesson_charges charge on charge.id = line.lesson_charge_id
     where document.org_id = ${input.orgId}::uuid and document.status = 'draft'
       and line.line_kind = 'lesson'
       and charge.enrollment_id = ${input.enrollmentId}::uuid
       and charge.occurrence_key = ${input.occurrenceKey}::timestamptz
       and charge.version < ${input.charge.version}
     order by document.id
       for update of document
  `;
  const results: Array<{
    documentId: string;
    action: 'replaced' | 'removed' | 'voided';
  }> = [];
  for (const line of stale) {
    await tx.billingDocumentLine.delete({ where: { id: line.lineId } });
    const { charge } = input;
    const keep =
      charge.outcome === 'billable' &&
      charge.paymentOption === 'pay_after' &&
      charge.amountMinor > 0 &&
      charge.billingAccountId === line.billingAccountId;
    if (keep)
      await tx.billingDocumentLine.create({
        data: {
          orgId: input.orgId,
          documentId: line.documentId,
          lineKind: 'lesson',
          enrollmentId: input.enrollmentId,
          learnerProfileId: line.learnerProfileId,
          classroomId: line.classroomId,
          description: line.description,
          lessonChargeId: charge.id,
          lessonCount: 1,
          amountMinor: BigInt(charge.amountMinor),
        },
      });
    const amounts = await tx.billingDocumentLine.findMany({
      where: { documentId: line.documentId },
      select: { amountMinor: true },
    });
    const totals = draftTotalsOf(amounts.map((row) => Number(row.amountMinor)));
    if (totals.action === 'void') {
      await tx.billingDocument.update({
        where: { id: line.documentId },
        data: {
          status: 'void',
          voidedAt: new Date(),
          voidReason: 'Every lesson on this draft changed',
          generationKey: `${line.generationKey}#void:${line.documentId}`,
        },
      });
      results.push({ documentId: line.documentId, action: 'voided' });
      continue;
    }
    await tx.billingDocument.update({
      where: { id: line.documentId },
      data: {
        kind: totals.kind,
        subtotalMinor: BigInt(totals.subtotalMinor),
        creditAppliedMinor: 0n,
        totalDueMinor: BigInt(totals.totalDueMinor),
      },
    });
    results.push({ documentId: line.documentId, action: keep ? 'replaced' : 'removed' });
  }
  return results;
}
