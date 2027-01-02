import {
  CHECKOUT_AUTO_RELOAD_WAIT_DAYS,
  type AutoReloadHoldReason,
} from '@iconicedu/shared-types';

/**
 * Family credit (add credit any time, auto-reload with a weekly cap): the pure
 * rules, kept apart from the database so every guard rail is unit-tested.
 *
 * Fixed safety rules that no organization or family setting can loosen:
 * - auto-reload never charges past the weekly maximum (the family's, and the
 *   organization's ceiling, whichever is lower), counting charges still
 *   processing;
 * - it pauses after AUTO_RELOAD_MAX_FAILURES failed charges until the family
 *   saves a new card, turns it on again, or a reload succeeds;
 * - accepted at checkout, it waits CHECKOUT_AUTO_RELOAD_WAIT_DAYS before its first
 *   charge: a new booking sets its credit aside at once, so it would otherwise
 *   charge again minutes after the family paid;
 * - one charge is in flight at a time, and at most `maxReloadsPerDay` attempts
 *   run in any 24 hours, failed ones included.
 */

export const AUTO_RELOAD_MAX_FAILURES = 3;
export const AUTO_RELOAD_WINDOW_MS = 7 * 24 * 60 * 60_000;
export const AUTO_RELOAD_DAY_MS = 24 * 60 * 60_000;

/** When auto-reload accepted while paying or booking may first charge. */
export function checkoutAutoReloadStart(now: Date) {
  return new Date(now.getTime() + CHECKOUT_AUTO_RELOAD_WAIT_DAYS * 24 * 60 * 60_000);
}

export interface CreditBounds {
  topUpMinMinor: number;
  topUpMaxMinor: number;
  weeklyCapMaxMinor: number;
  maxReloadsPerDay: number;
}

/** The column defaults, for an organization that has not published settings. */
export const DEFAULT_CREDIT_BOUNDS: CreditBounds = {
  topUpMinMinor: 1_000,
  topUpMaxMinor: 100_000,
  weeklyCapMaxMinor: 200_000,
  maxReloadsPerDay: 1,
};

const STEP_MINOR = 500;

/** Rounds up to a friendly amount (a multiple of 5 major units). */
function friendly(minor: number) {
  return Math.ceil(minor / STEP_MINOR) * STEP_MINOR;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

/**
 * Quick amounts and auto-reload suggestions from what the family's weekly
 * lessons cost: reload about a month of lessons when credit drops below about
 * a week, with room for two reloads a week. Without booked lessons the
 * suggestions fall back to the organization's bounds.
 */
export function suggestCredit(weeklyLessonsMinor: number, bounds: CreditBounds) {
  const weekly = Math.max(0, Math.round(weeklyLessonsMinor));
  const topUp = (minor: number) =>
    clamp(friendly(minor), bounds.topUpMinMinor, bounds.topUpMaxMinor);
  const base = weekly > 0 ? weekly : Math.max(bounds.topUpMinMinor, 2_500) / 2;
  const presetsMinor = [...new Set([topUp(base * 2), topUp(base * 4), topUp(base * 8)])];
  const reloadMinor = Math.min(topUp(base * 4), bounds.weeklyCapMaxMinor);
  const thresholdMinor = clamp(friendly(base), 0, reloadMinor);
  const weeklyCapMinor = clamp(reloadMinor * 2, reloadMinor, bounds.weeklyCapMaxMinor);
  return { presetsMinor, suggested: { thresholdMinor, reloadMinor, weeklyCapMinor } };
}

/** Why an amount to add now is refused, or null when it is within bounds. */
export function topUpAmountError(amountMinor: number, bounds: CreditBounds) {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0)
    return 'Enter an amount to add.';
  if (amountMinor < bounds.topUpMinMinor) return 'The amount is below the minimum.';
  if (amountMinor > bounds.topUpMaxMinor) return 'The amount is above the maximum.';
  return null;
}

/** Why auto-reload amounts are refused, or null when they fit the organization's bounds. */
export function autoReloadSettingsError(
  input: { thresholdMinor: number; reloadMinor: number; weeklyCapMinor: number },
  bounds: CreditBounds,
) {
  const amountError = topUpAmountError(input.reloadMinor, bounds);
  if (amountError) return `Reload amount: ${amountError.toLowerCase()}`;
  if (!Number.isSafeInteger(input.thresholdMinor) || input.thresholdMinor < 0)
    return 'Choose when to reload.';
  if (input.thresholdMinor > input.reloadMinor * 4)
    return 'Reload when credit drops below at most four reloads.';
  if (
    !Number.isSafeInteger(input.weeklyCapMinor) ||
    input.weeklyCapMinor < input.reloadMinor
  )
    return 'The weekly maximum must cover at least one reload.';
  if (input.weeklyCapMinor > bounds.weeklyCapMaxMinor)
    return 'The weekly maximum is above what this organization allows.';
  return null;
}

export interface AutoReloadState {
  availableMinor: number;
  thresholdMinor: number;
  reloadMinor: number;
  weeklyCapMinor: number;
  bounds: CreditBounds;
  hasCard: boolean;
  /** Accepted at checkout, and its first charge may not run yet. */
  waitingToStart?: boolean;
  /** Auto-reload charges in the last 7 days that are open or paid. */
  spentLast7dMinor: number;
  /** Auto-reload attempts in the last 24 hours, failed ones included. */
  attemptsLast24h: number;
  /** An auto-reload charge that has not finished yet. */
  inFlight: boolean;
  /** Failed charges since consent, the card was saved, or the last success. */
  failuresSinceReset: number;
}

export type AutoReloadDecision =
  | { action: 'charge'; amountMinor: number }
  | { action: 'wait' }
  | { action: 'hold'; reason: AutoReloadHoldReason };

/** Whether auto-reload charges now, waits, or is held for a reason the family can fix. */
export function planAutoReload(state: AutoReloadState): AutoReloadDecision {
  if (!state.hasCard) return { action: 'hold', reason: 'no_card' };
  if (state.failuresSinceReset >= AUTO_RELOAD_MAX_FAILURES)
    return { action: 'hold', reason: 'paused' };
  if (
    state.reloadMinor > state.bounds.topUpMaxMinor ||
    state.reloadMinor < state.bounds.topUpMinMinor
  )
    return { action: 'hold', reason: 'outside_limits' };
  if (state.waitingToStart) return { action: 'wait' };
  if (state.availableMinor >= state.thresholdMinor) return { action: 'wait' };
  if (state.inFlight) return { action: 'wait' };
  const cap = Math.min(state.weeklyCapMinor, state.bounds.weeklyCapMaxMinor);
  if (state.spentLast7dMinor + state.reloadMinor > cap)
    return { action: 'hold', reason: 'weekly_cap' };
  if (state.attemptsLast24h >= state.bounds.maxReloadsPerDay) return { action: 'wait' };
  return { action: 'charge', amountMinor: state.reloadMinor };
}
