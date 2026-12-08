import type {
  FamilyCreditHistoryVM,
  LegacyImportVM,
  LegacyPaymentLookupVM,
  LegacyPaymentRecordResultVM,
  LegacyPaymentVM,
  RecordLegacyPaymentPayload,
} from '@iconicedu/shared-types';

type ApiClient = {
  get<T>(
    path: string,
    params?: Record<string, string | undefined>,
    options?: { cache?: RequestCache },
  ): Promise<T>;
  post<T>(path: string, body: unknown): Promise<T>;
};

const NO_STORE = { cache: 'no-store' as const };
const id = encodeURIComponent;

/**
 * Staff calls for legacy Stripe Payment Link payments (TASK-042): look one up
 * on the organization's Stripe account, record it, import a CSV (dry run
 * first), and read a family's credit history (TASK-008).
 */
export function legacyPaymentsApi(api: ApiClient, orgId: string) {
  const base = `/billing/${id(orgId)}/legacy-payments`;
  return {
    lookupLegacyPayment: (input: { sourceAccountId?: string; transactionId: string }) =>
      api.post<LegacyPaymentLookupVM>(`${base}/lookup`, input),
    recordLegacyPayment: (input: RecordLegacyPaymentPayload) =>
      api.post<LegacyPaymentRecordResultVM>(base, input),
    legacyPayments: (familyId?: string) =>
      api.get<{ payments: LegacyPaymentVM[] }>(base, { familyId }, NO_STORE),
    importLegacyPayments: (input: { csv: string; fileName?: string; apply: boolean }) =>
      api.post<LegacyImportVM>(`${base}/import`, input),
    familyCreditHistory: (familyId: string, currency?: string) =>
      api.get<FamilyCreditHistoryVM>(
        `${base}/families/${id(familyId)}/credit-history`,
        { currency },
        NO_STORE,
      ),
  };
}

export const LEGACY_IMPORT_STATUS_LABELS = {
  ready: 'Ready',
  partial: 'Partly credit',
  refunded: 'Refunded',
  duplicate: 'Already recorded',
  currency_mismatch: 'Currency mismatch',
  unresolved: 'Unresolved',
  invalid: 'Needs fixing',
} as const;
