import type { Prisma } from '@prisma/client';
import type { AutoReloadVM, CreditLimitsVM } from '@iconicedu/shared-types';
import {
  AUTO_RELOAD_DAY_MS,
  AUTO_RELOAD_WINDOW_MS,
  DEFAULT_CREDIT_BOUNDS,
  planAutoReload,
  suggestCredit,
  type AutoReloadState,
  type CreditBounds,
} from './family-credit-plan';

type Db = Prisma.TransactionClient;

const FAILURE_LOOKBACK_MS = 30 * 24 * 60 * 60_000;

interface Account {
  id: string;
  orgId: string;
  familyId: string;
  currency: string;
}

/** The organization's credit bounds in effect at `now`, or the defaults. */
export async function readCreditBounds(
  db: Db,
  orgId: string,
  now = new Date(),
): Promise<CreditBounds> {
  const setting = await db.orgBillingSetting.findFirst({
    where: { orgId, effectiveFrom: { lte: now } },
    orderBy: { effectiveFrom: 'desc' },
    select: {
      creditTopUpMinMinor: true,
      creditTopUpMaxMinor: true,
      autoReloadWeeklyCapMaxMinor: true,
      autoReloadMaxPerDay: true,
    },
  });
  if (!setting) return DEFAULT_CREDIT_BOUNDS;
  return {
    topUpMinMinor: Number(setting.creditTopUpMinMinor),
    topUpMaxMinor: Number(setting.creditTopUpMaxMinor),
    weeklyCapMaxMinor: Number(setting.autoReloadWeeklyCapMaxMinor),
    maxReloadsPerDay: setting.autoReloadMaxPerDay,
  };
}

/** What the family's active weekly classrooms cost in one week, in this currency. */
export async function readWeeklyLessonsMinor(db: Db, account: Account) {
  const [row] = await db.$queryRaw<Array<{ total: bigint | null }>>`
    -- ADR-035: a class moved to another currency counts at its re-quoted price.
    select coalesce(sum((
             case when enrollment.billing_currency = hold.currency
                    then enrollment.quote -> 'lessons' -> -1 ->> 'priceMinor'
                    else (select change.preview -> 'lessons' -> 0 ->> 'newPriceMinor'
                            from public.tutoring_enrollment_changes change
                           where change.org_id = enrollment.org_id
                             and change.enrollment_id = enrollment.id
                             and change.kind = 'billing_currency'
                           order by change.created_at desc limit 1)
             end
           )::bigint), 0)::bigint as total
      from public.tutoring_enrollments enrollment
      join public.booking_holds hold on hold.org_id = enrollment.org_id and hold.id = enrollment.hold_id
     where enrollment.org_id = ${account.orgId}::uuid
       and enrollment.billing_family_id = ${account.familyId}::uuid
       and enrollment.status = 'active'
       and enrollment.billing_currency = ${account.currency}
  `;
  return Number(row?.total ?? 0);
}

/**
 * Recent auto-reload charges for the weekly maximum, the daily limit and the
 * failure pause. Failures count from the latest of consent, the card being
 * saved, or the last successful reload, so fixing the card resets the pause.
 */
export async function readAutoReloadActivity(
  db: Db,
  input: { billingAccountId: string; consentedAt: Date | null; cardSavedAt: Date | null },
  now: Date,
) {
  const lastPaid = await db.familyPayment.findFirst({
    where: {
      billingAccountId: input.billingAccountId,
      origin: 'auto_reload',
      status: 'paid',
    },
    orderBy: { paidAt: 'desc' },
    select: { paidAt: true },
  });
  const resetAt = [input.consentedAt, input.cardSavedAt, lastPaid?.paidAt ?? null]
    .filter((value): value is Date => value instanceof Date)
    .reduce((latest, value) => (value > latest ? value : latest), new Date(0));
  const recent = await db.familyPayment.findMany({
    where: {
      billingAccountId: input.billingAccountId,
      origin: 'auto_reload',
      // Failures older than a month no longer pause anything; this bounds the read.
      createdAt: {
        gt: new Date(
          Math.min(
            now.getTime() - AUTO_RELOAD_WINDOW_MS,
            Math.max(resetAt.getTime(), now.getTime() - FAILURE_LOOKBACK_MS),
          ),
        ),
      },
    },
    select: { status: true, amountMinor: true, createdAt: true },
  });
  const weekStart = now.getTime() - AUTO_RELOAD_WINDOW_MS;
  const dayStart = now.getTime() - AUTO_RELOAD_DAY_MS;
  return {
    spentLast7dMinor: recent
      .filter(
        (row) =>
          row.createdAt.getTime() > weekStart &&
          (row.status === 'open' || row.status === 'paid'),
      )
      .reduce((total, row) => total + Number(row.amountMinor), 0),
    attemptsLast24h: recent.filter((row) => row.createdAt.getTime() > dayStart).length,
    inFlight: recent.some((row) => row.status === 'open'),
    failuresSinceReset: recent.filter(
      (row) =>
        row.status === 'failed' &&
        row.createdAt > resetAt &&
        row.createdAt.getTime() > now.getTime() - FAILURE_LOOKBACK_MS,
    ).length,
  };
}

/** The family's auto-reload settings and the state the guard rails see now. */
export async function readAutoReloadState(
  db: Db,
  account: Account,
  input: { availableMinor: number; bounds: CreditBounds; now: Date },
): Promise<{
  setting: Awaited<ReturnType<Db['familyAutoReloadSetting']['findUnique']>>;
  state: AutoReloadState | null;
  card: { createdAt: Date } | null;
}> {
  const [setting, card] = await Promise.all([
    db.familyAutoReloadSetting.findUnique({ where: { billingAccountId: account.id } }),
    db.familyPaymentMethod.findFirst({
      where: { billingAccountId: account.id, status: 'active' },
      select: { createdAt: true },
    }),
  ]);
  if (!setting) return { setting, state: null, card };
  const activity = await readAutoReloadActivity(
    db,
    {
      billingAccountId: account.id,
      consentedAt: setting.consentedAt,
      cardSavedAt: card?.createdAt ?? null,
    },
    input.now,
  );
  return {
    setting,
    card,
    state: {
      availableMinor: input.availableMinor,
      thresholdMinor: Number(setting.thresholdMinor),
      reloadMinor: Number(setting.reloadMinor),
      weeklyCapMinor: Number(setting.weeklyCapMinor),
      bounds: input.bounds,
      hasCard: Boolean(card),
      waitingToStart: Boolean(
        setting.firstChargeAfter && setting.firstChargeAfter > input.now,
      ),
      ...activity,
    },
  };
}

/** The auto-reload and credit-limit parts of a family billing account VM. */
export async function readCreditVM(
  db: Db,
  account: Account,
  availableMinor: number,
  now = new Date(),
): Promise<{ autoReload: AutoReloadVM | null; creditLimits: CreditLimitsVM }> {
  const bounds = await readCreditBounds(db, account.orgId, now);
  const [weeklyLessonsMinor, { setting, state }] = await Promise.all([
    readWeeklyLessonsMinor(db, account),
    readAutoReloadState(db, account, { availableMinor, bounds, now }),
  ]);
  const decision = setting?.enabled && state ? planAutoReload(state) : null;
  return {
    autoReload:
      setting && state
        ? {
            enabled: setting.enabled,
            thresholdMinor: state.thresholdMinor,
            reloadMinor: state.reloadMinor,
            weeklyCapMinor: state.weeklyCapMinor,
            spentThisWeekMinor: state.spentLast7dMinor,
            holdReason: decision?.action === 'hold' ? decision.reason : null,
            consentedAt: setting.consentedAt?.toISOString() ?? null,
            startsAt: state.waitingToStart
              ? (setting.firstChargeAfter?.toISOString() ?? null)
              : null,
          }
        : null,
    creditLimits: {
      topUpMinMinor: bounds.topUpMinMinor,
      topUpMaxMinor: bounds.topUpMaxMinor,
      weeklyCapMaxMinor: bounds.weeklyCapMaxMinor,
      maxReloadsPerDay: bounds.maxReloadsPerDay,
      weeklyLessonsMinor,
      ...suggestCredit(weeklyLessonsMinor, bounds),
    },
  };
}
