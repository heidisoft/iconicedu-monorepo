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
): Promise<
  Array<{ documentId: string; action: 'replaced' | 'removed' | 'voided' | 'moved' }>
> {
  const stale = await tx.$queryRaw<
    Array<{
      lineId: string;
      documentId: string;
      billingAccountId: string;
      generationKey: string;
      description: string;
      learnerProfileId: string | null;
      classroomId: string | null;
      periodMonth: Date | null;
    }>
  >`
    select line.id as "lineId", document.id as "documentId",
           document.billing_account_id as "billingAccountId",
           document.period_month as "periodMonth",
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
    action: 'replaced' | 'removed' | 'voided' | 'moved';
  }> = [];
  const { charge } = input;
  const billable =
    charge.outcome === 'billable' &&
    charge.paymentOption === 'pay_after' &&
    charge.amountMinor > 0;
  for (const line of stale) {
    await tx.billingDocumentLine.delete({ where: { id: line.lineId } });
    const keep = billable && charge.billingAccountId === line.billingAccountId;
    const lessonLine = (documentId: string) =>
      tx.billingDocumentLine.create({
        data: {
          orgId: input.orgId,
          documentId,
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
    if (keep) await lessonLine(line.documentId);
    results.push(await retotal(tx, line, keep ? 'replaced' : 'removed'));
    // TASK-015: a billing-family change moves the lesson onto the new family's
    // open draft for the same month, if it has one; otherwise its next bill
    // picks the lesson up.
    if (billable && !keep && line.periodMonth) {
      const [target] = await tx.$queryRaw<Array<{ id: string; generationKey: string }>>`
        select id, generation_key as "generationKey" from public.billing_documents
         where org_id = ${input.orgId}::uuid
           and billing_account_id = ${charge.billingAccountId}::uuid
           and status = 'draft' and kind in ('lessons_bill', 'credit_note')
           and period_month = ${line.periodMonth}::date
         limit 1
           for update
      `;
      if (target) {
        await lessonLine(target.id);
        results.push(
          await retotal(
            tx,
            { documentId: target.id, generationKey: target.generationKey },
            'moved',
          ),
        );
      }
    }
  }
  return results;
}

async function retotal<A extends 'replaced' | 'removed' | 'moved'>(
  tx: Tx,
  document: { documentId: string; generationKey: string },
  action: A,
): Promise<{ documentId: string; action: A | 'voided' }> {
  const amounts = await tx.billingDocumentLine.findMany({
    where: { documentId: document.documentId },
    select: { amountMinor: true },
  });
  const totals = draftTotalsOf(amounts.map((row) => Number(row.amountMinor)));
  if (totals.action === 'void') {
    await tx.billingDocument.update({
      where: { id: document.documentId },
      data: {
        status: 'void',
        voidedAt: new Date(),
        voidReason: 'Every lesson on this draft changed',
        generationKey: `${document.generationKey}#void:${document.documentId}`,
      },
    });
    return { documentId: document.documentId, action: 'voided' };
  }
  await tx.billingDocument.update({
    where: { id: document.documentId },
    data: {
      kind: totals.kind,
      subtotalMinor: BigInt(totals.subtotalMinor),
      creditAppliedMinor: 0n,
      totalDueMinor: BigInt(totals.totalDueMinor),
    },
  });
  return { documentId: document.documentId, action };
}
