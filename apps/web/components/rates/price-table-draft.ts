import { familyHourlyMinor, gradesBetween } from '@iconicedu/shared-types';
import type {
  FamilyPricingMethod,
  PriceTableClassVM,
  PriceTableRange,
  PriceTableRowVM,
  PriceTableVM,
  SavePriceTableRowPayload,
} from '@iconicedu/shared-types';
import { parseMajorToMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import { amountValue, convertMinor } from './amounts';

/** One row of the price table while it is edited. Empty amounts mean "the usual price". */
export interface DraftRow {
  key: string;
  subjectId: string;
  /** The saved row it starts from; null for one being added. */
  saved: PriceTableRowVM | null;
  /** Fixed for a saved row; worked out from `from` and `to` for a new one. */
  gradeIds: string[] | null;
  from: string;
  to: string;
  pay: string;
  method: FamilyPricingMethod;
  amount: string;
  removed: boolean;
}

/** A rule's amount as typed: a percentage, or money. */
const ruleAmount = (method: FamilyPricingMethod, amount: number, currency: string) =>
  method === 'plus_percent' ? String(amount / 100) : amountValue(amount, currency);

export const ownRule = (row: PriceTableRowVM | null) =>
  row?.familyPricing?.current ?? null;

function startOf(row: PriceTableRowVM | null, table: PriceTableVM) {
  const rule = ownRule(row);
  return {
    pay: amountValue(row?.tutorPay.current?.amountMinor, table.payCurrency),
    method: rule?.method ?? ('fixed_rate' as const),
    amount: rule ? ruleAmount(rule.method, rule.amount, table.familyCurrency) : '',
  };
}

export function draftOf(
  subjectId: string,
  range: PriceTableRange,
  table: PriceTableVM,
): DraftRow {
  const saved = range.rows[0]!;
  return {
    key: `${subjectId}|${range.gradeIds?.join('-') ?? 'all'}`,
    subjectId,
    saved,
    gradeIds: range.gradeIds,
    from: '',
    to: '',
    ...startOf(saved, table),
    removed: false,
  };
}

export function newDraft(
  subjectId: string,
  key: string,
  from: string,
  to: string,
): DraftRow {
  return {
    key,
    subjectId,
    saved: null,
    gradeIds: gradesBetween(from, to),
    from,
    to,
    pay: '',
    method: 'fixed_rate',
    amount: '',
    removed: false,
  };
}

function typedRule(row: DraftRow, currency: string) {
  const text = row.amount.trim();
  if (!text) return undefined;
  if (row.method !== 'plus_percent') return parseMajorToMinor(text, currency);
  return /^\d+(\.\d{1,2})?$/.test(text) ? Math.round(Number(text) * 100) : null;
}

/** What to save for one row: nothing when it didn't change, or what is wrong with it. */
export function changeOf(
  row: DraftRow,
  table: PriceTableVM,
): { change?: SavePriceTableRowPayload; error?: string } {
  const start = startOf(row.saved, table);
  const base = { subjectId: row.subjectId, gradeIds: row.gradeIds };
  if (row.removed) {
    const { tutorPay, familyPricing } = row.saved ?? {};
    return {
      change: {
        ...base,
        ...(tutorPay?.current || tutorPay?.upcoming ? { tutorPayMinor: 0 } : {}),
        ...(familyPricing?.current || familyPricing?.upcoming
          ? { familyPricing: { method: 'none' as const, amount: 0 } }
          : {}),
      },
    };
  }
  const change: SavePriceTableRowPayload = { ...base };
  if (row.pay.trim() !== start.pay) {
    const pay = row.pay.trim() ? parseMajorToMinor(row.pay, table.payCurrency) : 0;
    if (pay === null) return { error: 'Enter amounts like 45.00.' };
    change.tutorPayMinor = pay;
  }
  if (
    row.amount.trim() !== start.amount ||
    (row.amount.trim() && row.method !== start.method)
  ) {
    const amount = typedRule(row, table.familyCurrency);
    if (amount === null || (amount === 0 && row.method === 'fixed_rate'))
      return {
        error:
          row.method === 'plus_percent'
            ? 'Enter a percentage like 20.'
            : 'Enter amounts like 45.00.',
      };
    change.familyPricing =
      amount === undefined
        ? { method: 'none', amount: 0 }
        : { method: row.method, amount };
  }
  return change.tutorPayMinor === undefined && !change.familyPricing ? {} : { change };
}

/** One hour as typed now, in the families' currency. Null while it can't be worked out. */
export function hourOf(row: DraftRow, table: PriceTableVM, fallback: PriceTableRowVM) {
  const base = row.saved ?? fallback;
  const pay = row.pay.trim()
    ? parseMajorToMinor(row.pay, table.payCurrency)
    : row.saved?.tutorPay.current
      ? null
      : (base.tutorHourly?.amountMinor ?? null);
  if (pay === null) return null;
  const tutorMinor = convertMinor(
    pay,
    table.payCurrency,
    table.familyCurrency,
    base.hourlyPrice?.rate,
  );
  if (tutorMinor === null) return null;
  const amount = typedRule(row, table.familyCurrency);
  if (amount === null) return null;
  const usual = base.hourlyPrice;
  const familyMinor =
    amount !== undefined
      ? familyHourlyMinor({ method: row.method, amount }, tutorMinor)
      : ownRule(row.saved)
        ? null
        : // A price built on the tutor's rate moves with it, so only a fixed one is known.
          usual &&
            (usual.source.endsWith('_family_price') ||
              pay === base.tutorHourly?.amountMinor)
          ? usual.familyMinor
          : null;
  if (familyMinor === null) return null;
  return { familyMinor, tutorMinor, marginMinor: familyMinor - tutorMinor };
}

/** The changed row that prices a student: their grade's, else the one for every grade. */
const rowFor = (
  rows: readonly SavePriceTableRowPayload[],
  subjectId: string,
  gradeId: string | null,
) => {
  const forSubject = rows.filter((row) => row.subjectId === subjectId);
  return (
    forSubject.find((row) => gradeId !== null && row.gradeIds?.includes(gradeId)) ??
    forSubject.find((row) => row.gradeIds === null)
  );
};

export interface AffectedClass {
  room: PriceTableClassVM;
  /** Its students have different new prices, so it is changed on its own page. */
  mixed: boolean;
  tutorPayMinor?: number;
  /** What the academy would keep for an hour with the new amounts; null when unknown. */
  marginMinor: number | null;
}

/** ADR-043 §7: the tutor's classes the changed rows would reach. */
export function affectedClasses(
  classes: readonly PriceTableClassVM[],
  changes: readonly SavePriceTableRowPayload[],
  table: PriceTableVM,
): AffectedClass[] {
  return classes.flatMap((room): AffectedClass[] => {
    const rows = new Set(
      room.gradeIds.map((gradeId) => rowFor(changes, room.subjectId, gradeId)),
    );
    const [row] = rows;
    if (rows.size > 1) return [{ room, mixed: true, marginMinor: null }];
    const paying = room.families?.find(
      ({ currency }) => currency === table.familyCurrency,
    );
    const price =
      row?.familyPricing?.method === 'fixed_rate' && paying
        ? row.familyPricing.amount
        : undefined;
    if (!row || (row.tutorPayMinor === undefined && price === undefined)) return [];
    const { margin } = room;
    let marginMinor: number | null = null;
    if (margin) {
      const raise =
        row.tutorPayMinor === undefined
          ? 0
          : room.tutorHourlyMinor === null || row.tutorPayMinor === 0
            ? null
            : convertMinor(
                row.tutorPayMinor - room.tutorHourlyMinor,
                table.payCurrency,
                margin.currency,
                margin.exchangeRate,
              );
      if (raise !== null)
        marginMinor =
          margin.amountMinor -
          raise +
          (price !== undefined && paying ? price * paying.count - paying.hourlyMinor : 0);
    }
    return [
      {
        room,
        mixed: false,
        ...(row.tutorPayMinor === undefined ? {} : { tutorPayMinor: row.tutorPayMinor }),
        marginMinor,
      },
    ];
  });
}
