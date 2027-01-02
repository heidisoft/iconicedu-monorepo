import type { BillingDocumentDetailVM, FamilyStatementVM } from '@iconicedu/shared-types';
import { currencyMinorDigits, minorToMajor } from '@iconicedu/utils';

/**
 * TASK-009: a small, dependency-free PDF writer for top-ups, bills and credit
 * notes. Documents are text only, so the standard Helvetica fonts (which every
 * PDF reader has) are enough: nothing is embedded and nothing is fetched.
 * Text outside WinAnsi (Latin-1) is replaced with '?', since standard fonts
 * cannot show it.
 */

const PAGE_WIDTH = 595; // A4 in points
const PAGE_HEIGHT = 842;
const MARGIN = 50;
const LINE_HEIGHT = 16;
const LINES_PER_PAGE = Math.floor((PAGE_HEIGHT - 2 * MARGIN) / LINE_HEIGHT);

export interface PdfLine {
  text: string;
  bold?: boolean;
  size?: number;
  /** Right-aligned text on the same line (amounts). */
  right?: string;
}

function pdfText(value: string) {
  return value
    .normalize('NFKD')
    .replace(/[^\x20-\x7e\xa0-\xff]/g, (char) => (/[̀-ͯ]/.test(char) ? '' : '?'))
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

/** Approximate Helvetica width; good enough to right-align amounts. */
function textWidth(value: string, size: number) {
  return value.length * size * 0.5;
}

function pageStream(lines: PdfLine[]) {
  const ops: string[] = [];
  let y = PAGE_HEIGHT - MARGIN;
  for (const line of lines) {
    const size = line.size ?? 10;
    const font = line.bold ? 'F2' : 'F1';
    if (line.text)
      ops.push(`BT /${font} ${size} Tf ${MARGIN} ${y} Td (${pdfText(line.text)}) Tj ET`);
    if (line.right) {
      const x = PAGE_WIDTH - MARGIN - textWidth(line.right, size);
      ops.push(
        `BT /${font} ${size} Tf ${x.toFixed(1)} ${y} Td (${pdfText(line.right)}) Tj ET`,
      );
    }
    y -= Math.max(LINE_HEIGHT, size + 6);
  }
  return ops.join('\n');
}

/** Builds a PDF from lines of text, starting a new page when one fills up. */
export function renderPdf(lines: PdfLine[], title: string): Buffer {
  const pages: PdfLine[][] = [];
  for (let index = 0; index < Math.max(lines.length, 1); index += LINES_PER_PAGE)
    pages.push(lines.slice(index, index + LINES_PER_PAGE));

  // Objects: 1 catalog, 2 pages, 3 font, 4 bold font, 5 info, then a page and its content per page.
  const objects: string[] = [];
  const pageIds = pages.map((_, index) => 6 + index * 2);
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  objects[3] =
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objects[4] =
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  objects[5] = `<< /Title (${pdfText(title)}) /Producer (iconicedu billing) >>`;
  pages.forEach((page, index) => {
    const pageId = pageIds[index]!;
    const stream = pageStream(page);
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
      `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageId + 1} 0 R >>`;
    objects[pageId + 1] =
      `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`;
  });

  let body = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = Buffer.byteLength(body, 'latin1');
    body += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xrefAt = Buffer.byteLength(body, 'latin1');
  body += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id += 1)
    body += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

const KIND_TITLE: Record<BillingDocumentDetailVM['kind'], string> = {
  credit_top_up: 'Credit top-up',
  catch_up_top_up: 'Catch-up top-up',
  lessons_bill: 'Lessons bill',
  credit_note: 'Credit note',
};

export function formatMoney(minor: number, currency: string) {
  const sign = minor < 0 ? '-' : '';
  const digits = currencyMinorDigits(currency);
  const major = minorToMajor(Math.abs(minor), currency).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return `${currency} ${sign}${major}`;
}

export function billingDocumentFileName(document: BillingDocumentDetailVM) {
  const kind = document.kind.replace(/_/g, '-');
  return `${kind}-${document.number ?? 'draft'}-${document.periodMonth}.pdf`;
}

/** The lines of a top-up, bill or credit note, in the order the family reads them. */
export function billingDocumentPdfLines(
  document: BillingDocumentDetailVM,
  orgName: string,
): PdfLine[] {
  const money = (minor: number) => formatMoney(minor, document.currency);
  const lines: PdfLine[] = [
    { text: document.issuer?.legalName ?? orgName, bold: true, size: 16 },
    // TASK-027: receipt identity (REQ-013) and the tenant's tax ID (REQ-017).
    ...(document.issuer
      ? [
          ...document.issuer.address.split('\n').map((text) => ({ text })),
          ...(document.issuer.taxId
            ? [{ text: `Tax ID: ${document.issuer.taxId}` }]
            : []),
          { text: `Questions: ${document.issuer.supportEmail}` },
          { text: '' },
        ]
      : []),
    {
      text: `${KIND_TITLE[document.kind]}${document.number !== null ? ` #${document.number}` : ' (draft)'}`,
      bold: true,
      size: 13,
    },
    { text: '' },
    { text: `Family: ${document.familyName ?? 'Family'}` },
    { text: `For: ${document.periodMonth}` },
    { text: `Status: ${document.status}` },
  ];
  if (document.issuedAt)
    lines.push({ text: `Issued: ${document.issuedAt.slice(0, 10)}` });
  if (document.dueDate) lines.push({ text: `Due: ${document.dueDate}` });
  lines.push({ text: '' }, { text: 'Item', bold: true, right: 'Amount' });
  for (const line of document.lines)
    lines.push({
      text: `${line.description}${line.lessonCount > 0 ? ` (${line.lessonCount} lesson${line.lessonCount === 1 ? '' : 's'})` : ''}`,
      right: money(line.amountMinor),
    });
  if (document.lines.length === 0) lines.push({ text: 'No items' });
  lines.push({ text: '' }, { text: 'Subtotal', right: money(document.subtotalMinor) });
  // Line amounts already include tax; show the tax they contain (REQ-017).
  if (document.taxMinor && document.tax)
    lines.push({
      text: `Includes ${document.tax.label} (${document.tax.basisPoints / 100}%)`,
      right: money(document.taxMinor),
    });
  if (document.creditAppliedMinor > 0)
    lines.push({ text: 'Credit applied', right: money(-document.creditAppliedMinor) });
  if (document.kind !== 'credit_note') {
    lines.push({ text: 'Total due', bold: true, right: money(document.totalDueMinor) });
    if (document.status === 'issued')
      lines.push({
        text: 'Outstanding',
        bold: true,
        right: money(document.outstandingMinor),
      });
  } else {
    lines.push({
      text: 'Added to your credit',
      bold: true,
      right: money(-document.subtotalMinor),
    });
  }
  if (document.status === 'void')
    lines.push({ text: '' }, { text: 'This document is void.', bold: true });
  return lines;
}

export function renderBillingDocumentPdf(
  document: BillingDocumentDetailVM,
  orgName: string,
) {
  return renderPdf(
    billingDocumentPdfLines(document, orgName),
    `${KIND_TITLE[document.kind]} ${document.number ?? 'draft'}`,
  );
}

const monthLabel = (month: string) =>
  new Date(`${month}-01T00:00:00.000Z`).toLocaleString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

export function familyStatementFileName(statement: FamilyStatementVM) {
  return `family-statement-${statement.month}-${statement.currency.toLowerCase()}.pdf`;
}

/**
 * REQ-011 / TASK-023: the downloadable copy of the monthly family statement.
 * It lists every learner and classroom, the open items **Pay all due**
 * settles, and what happens while something is unpaid. It is a summary and
 * says so: the statement itself is never payable.
 */
export function familyStatementPdfLines(
  statement: FamilyStatementVM,
  orgName: string,
): PdfLine[] {
  const money = (minor: number) => formatMoney(minor, statement.currency);
  const lines: PdfLine[] = [
    { text: orgName, bold: true, size: 16 },
    { text: `Family statement, ${monthLabel(statement.month)}`, bold: true, size: 13 },
    { text: '' },
    { text: `Family: ${statement.familyName ?? 'Family'}` },
    { text: 'Due now', bold: true, right: money(statement.totalDueMinor) },
    { text: 'Credit available', right: money(statement.creditAvailableMinor) },
  ];
  if (statement.nextDueDate)
    lines.push({ text: `Next payment date: ${statement.nextDueDate}` });
  if (statement.graceEndsOn)
    lines.push({
      text: `Grace period: ${statement.gracePeriodDays} days, until ${statement.graceEndsOn}`,
    });
  for (const learner of statement.learners) {
    lines.push(
      { text: '' },
      { text: learner.learnerName ?? 'Learner', bold: true, size: 12 },
    );
    for (const room of learner.classrooms) {
      const title = room.classroomTitle ?? 'Classroom';
      lines.push({
        text: `${title} - ${room.paymentOption === 'pay_after' ? 'Pay after lessons' : 'Lesson credit'}${room.status === 'paused' ? ' (paused)' : ''}`,
      });
      if (room.paymentOption === 'pay_after')
        lines.push({
          text: `  ${monthLabel(statement.month)} lessons (${room.billedLessonCount})`,
          right: money(room.billedMinor),
        });
      else
        lines.push({
          text: `  ${monthLabel(statement.nextMonth)} top-up (${room.topUpLessonCount} lessons)`,
          right: money(room.topUpMinor),
        });
      if (room.reservedCreditMinor > 0)
        lines.push({
          text: '  Credit reserved for upcoming lessons',
          right: money(room.reservedCreditMinor),
        });
    }
  }
  lines.push({ text: '' }, { text: 'Open items', bold: true, size: 12 });
  if (!statement.openItems.length) lines.push({ text: 'Nothing is due.' });
  for (const item of statement.openItems)
    lines.push({
      text: `${item.description} (due ${item.dueDate})`,
      right: money(item.outstandingMinor),
    });
  if (statement.firstOfMonthLessons.length) {
    lines.push({ text: '' }, { text: 'Lessons on the 1st', bold: true });
    for (const lesson of statement.firstOfMonthLessons)
      lines.push({
        text: `${lesson.billingDate}: ${[lesson.learnerName, lesson.classroomTitle].filter(Boolean).join(', ')}`,
      });
  }
  if (statement.whileUnpaid.length) {
    lines.push({ text: '' }, { text: 'While something is unpaid', bold: true });
    for (const text of statement.whileUnpaid) lines.push({ text });
  }
  lines.push(
    { text: '' },
    {
      text: 'This statement is a summary. Pay the open items from Billing with Pay all due.',
    },
  );
  return lines;
}

export function renderFamilyStatementPdf(statement: FamilyStatementVM, orgName: string) {
  return renderPdf(
    familyStatementPdfLines(statement, orgName),
    `Family statement ${statement.month}`,
  );
}
