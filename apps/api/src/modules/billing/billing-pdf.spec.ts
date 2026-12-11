import type { BillingDocumentDetailVM, FamilyStatementVM } from '@iconicedu/shared-types';
import {
  familyStatementFileName,
  familyStatementPdfLines,
  renderFamilyStatementPdf,
  billingDocumentFileName,
  billingDocumentPdfLines,
  formatMoney,
  renderBillingDocumentPdf,
  renderPdf,
} from './billing-pdf';

const bill: BillingDocumentDetailVM = {
  id: 'doc-1',
  kind: 'lessons_bill',
  status: 'issued',
  number: 42,
  currency: 'USD',
  familyId: 'family-1',
  familyName: 'Rivera (family)',
  periodMonth: '2026-11',
  dueDate: '2026-12-14',
  subtotalMinor: 12_000,
  creditAppliedMinor: 2_000,
  totalDueMinor: 10_000,
  outstandingMinor: 10_000,
  issuedAt: '2026-12-04T09:00:00.000Z',
  lines: [
    {
      id: 'l1',
      kind: 'lesson',
      description: 'Zoë, Maths',
      lessonCount: 3,
      amountMinor: 12_000,
    },
  ],
};

describe('billing document PDF', () => {
  it('writes a well-formed PDF whose cross-reference offsets point at each object', () => {
    const pdf = renderBillingDocumentPdf(bill, 'Iconic Academy');
    const text = pdf.toString('latin1');
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    const xrefAt = Number(/startxref\n(\d+)/.exec(text)![1]);
    expect(text.slice(xrefAt, xrefAt + 4)).toBe('xref');
    const offsets = [...text.slice(xrefAt).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) =>
      Number(m[1]),
    );
    offsets.forEach((offset, index) =>
      expect(text.slice(offset).startsWith(`${index + 1} 0 obj`)).toBe(true),
    );
    // Parentheses are escaped and accents dropped to what the standard font shows.
    expect(text).toContain('Family: Rivera \\(family\\)');
    expect(text).toContain('Zoe, Maths \\(3 lessons\\)');
    expect(text).toContain('USD 100.00');
  });

  it('lists the totals a family reads, and marks credit notes and void documents', () => {
    const lines = billingDocumentPdfLines(bill, 'Academy').map((line) => [
      line.text,
      line.right,
    ]);
    expect(lines).toContainEqual(['Credit applied', 'USD -20.00']);
    expect(lines).toContainEqual(['Total due', 'USD 100.00']);
    const note = billingDocumentPdfLines(
      {
        ...bill,
        kind: 'credit_note',
        status: 'void',
        subtotalMinor: -500,
        totalDueMinor: 0,
        creditAppliedMinor: 0,
      },
      'Academy',
    ).map((line) => line.text);
    expect(note).toContain('Added to your credit');
    expect(note).toContain('This document is void.');
    expect(note).not.toContain('Total due');
  });

  it('shows the receipt identity, tax ID and the tax the amounts include (TASK-027)', () => {
    const lines = billingDocumentPdfLines(
      {
        ...bill,
        taxMinor: 1_091,
        tax: { label: 'GST', basisPoints: 1000, inclusive: false },
        issuer: {
          legalName: 'Iconic Academy Pty Ltd',
          address: '1 Example St\nSydney',
          taxId: 'ABN 00 000 000 000',
          supportEmail: 'billing@example.com',
          logoUrl: null,
        },
      },
      'Academy',
    ).map((line) => [line.text, line.right]);
    expect(lines[0]).toEqual(['Iconic Academy Pty Ltd', undefined]);
    expect(lines).toContainEqual(['Sydney', undefined]);
    expect(lines).toContainEqual(['Tax ID: ABN 00 000 000 000', undefined]);
    expect(lines).toContainEqual(['Includes GST (10%)', 'USD 10.91']);
  });

  it('starts a new page when the lines do not fit', () => {
    const many = Array.from({ length: 120 }, (_, i) => ({ text: `Line ${i}` }));
    expect(renderPdf(many, 'Long').toString('latin1')).toMatch(/\/Count 3 /);
  });

  it('names files and formats money', () => {
    expect(billingDocumentFileName(bill)).toBe('lessons-bill-42-2026-11.pdf');
    expect(billingDocumentFileName({ ...bill, number: null })).toBe(
      'lessons-bill-draft-2026-11.pdf',
    );
    expect(formatMoney(123_456, 'GBP')).toBe('GBP 1,234.56');
    expect(formatMoney(-5, 'USD')).toBe('USD -0.05');
    expect(formatMoney(4500, 'JPY')).toBe('JPY 4,500');
    expect(formatMoney(12_345, 'KWD')).toBe('KWD 12.345');
  });
});

describe('family statement PDF (REQ-011)', () => {
  const statement: FamilyStatementVM = {
    familyId: 'family-1',
    familyName: 'Rivera',
    currency: 'USD',
    month: '2026-12',
    nextMonth: '2027-01',
    learners: [
      {
        learnerProfileId: 'maya',
        learnerName: 'Maya',
        classrooms: [
          {
            enrollmentId: 'e1',
            classroomId: 'c1',
            classroomTitle: 'Algebra',
            paymentOption: 'lesson_credit',
            status: 'active',
            billedMinor: 0,
            billedLessonCount: 0,
            topUpMinor: 16_000,
            topUpLessonCount: 4,
            reservedCreditMinor: 4_000,
          },
        ],
      },
      {
        learnerProfileId: 'leo',
        learnerName: 'Leo',
        classrooms: [
          {
            enrollmentId: 'e2',
            classroomId: 'c2',
            classroomTitle: 'Piano',
            paymentOption: 'pay_after',
            status: 'paused',
            billedMinor: 8_000,
            billedLessonCount: 2,
            topUpMinor: 0,
            topUpLessonCount: 0,
            reservedCreditMinor: 0,
          },
        ],
      },
    ],
    openItems: [
      {
        kind: 'document',
        id: 'doc-1',
        outstandingMinor: 8_000,
        dueDate: '2027-01-10',
        description: 'December lessons',
      },
    ],
    totalDueMinor: 24_000,
    creditAvailableMinor: 1_000,
    nextDueDate: '2027-01-01',
    gracePeriodDays: 7,
    graceEndsOn: '2027-01-08',
    firstOfMonthLessons: [],
    whileUnpaid: ['Maya can keep joining until Tue 6 Jan. Add credit any time.'],
  };

  it('lists every learner and classroom, the open items and that it is only a summary', () => {
    const lines = familyStatementPdfLines(statement, 'Iconic Academy');
    const text = lines.map((line) => `${line.text}|${line.right ?? ''}`).join('\n');
    expect(text).toContain('Family statement, December 2026|');
    expect(text).toContain('Due now|USD 240.00');
    expect(text).toContain('Algebra - Lesson credit|');
    expect(text).toContain('January 2027 top-up (4 lessons)|USD 160.00');
    expect(text).toContain('Piano - Pay after lessons (paused)|');
    expect(text).toContain('December 2026 lessons (2)|USD 80.00');
    expect(text).toContain('December lessons (due 2027-01-10)|USD 80.00');
    expect(text).toContain('Maya can keep joining');
    expect(text).toContain('This statement is a summary.');
  });

  it('renders a PDF with a stable file name', () => {
    expect(renderFamilyStatementPdf(statement, 'Iconic').toString('latin1')).toMatch(
      /^%PDF-1.4/,
    );
    expect(familyStatementFileName(statement)).toBe('family-statement-2026-12-usd.pdf');
  });
});
