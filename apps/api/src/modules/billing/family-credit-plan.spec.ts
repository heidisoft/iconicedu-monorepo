import {
  AUTO_RELOAD_MAX_FAILURES,
  DEFAULT_CREDIT_BOUNDS,
  autoReloadSettingsError,
  checkoutAutoReloadStart,
  planAutoReload,
  suggestCredit,
  topUpAmountError,
  type AutoReloadState,
} from './family-credit-plan';

const bounds = DEFAULT_CREDIT_BOUNDS;

function state(overrides: Partial<AutoReloadState> = {}): AutoReloadState {
  return {
    availableMinor: 2_000,
    thresholdMinor: 5_000,
    reloadMinor: 20_000,
    weeklyCapMinor: 40_000,
    bounds,
    hasCard: true,
    spentLast7dMinor: 0,
    attemptsLast24h: 0,
    inFlight: false,
    failuresSinceReset: 0,
    ...overrides,
  };
}

describe('suggestCredit', () => {
  it('suggests about a month of lessons, reloading below about a week', () => {
    const { presetsMinor, suggested } = suggestCredit(4_500, bounds);
    expect(presetsMinor).toEqual([9_000, 18_000, 36_000]);
    expect(suggested).toEqual({
      thresholdMinor: 4_500,
      reloadMinor: 18_000,
      weeklyCapMinor: 36_000,
    });
  });

  it('keeps every suggestion within the organization bounds', () => {
    const tight = { ...bounds, topUpMaxMinor: 10_000, weeklyCapMaxMinor: 15_000 };
    const { presetsMinor, suggested } = suggestCredit(9_000, tight);
    expect(Math.max(...presetsMinor)).toBeLessThanOrEqual(10_000);
    expect(suggested.reloadMinor).toBe(10_000);
    expect(suggested.weeklyCapMinor).toBe(15_000);
    expect(suggested.thresholdMinor).toBeLessThanOrEqual(suggested.reloadMinor);
    expect(autoReloadSettingsError(suggested, tight)).toBeNull();
  });

  it('falls back to the bounds without booked lessons', () => {
    const { presetsMinor, suggested } = suggestCredit(0, bounds);
    expect(presetsMinor.length).toBeGreaterThan(0);
    expect(presetsMinor.every((amount) => amount >= bounds.topUpMinMinor)).toBe(true);
    expect(autoReloadSettingsError(suggested, bounds)).toBeNull();
  });
});

describe('topUpAmountError', () => {
  it('accepts amounts within the bounds and refuses the rest', () => {
    expect(topUpAmountError(5_000, bounds)).toBeNull();
    expect(topUpAmountError(999, bounds)).toMatch(/minimum/);
    expect(topUpAmountError(100_001, bounds)).toMatch(/maximum/);
    expect(topUpAmountError(10.5, bounds)).toMatch(/Enter/);
  });
});

describe('autoReloadSettingsError', () => {
  it('needs a weekly maximum covering one reload, within the org ceiling', () => {
    expect(
      autoReloadSettingsError(
        { thresholdMinor: 5_000, reloadMinor: 20_000, weeklyCapMinor: 10_000 },
        bounds,
      ),
    ).toMatch(/at least one reload/);
    expect(
      autoReloadSettingsError(
        { thresholdMinor: 5_000, reloadMinor: 20_000, weeklyCapMinor: 300_000 },
        bounds,
      ),
    ).toMatch(/organization allows/);
    expect(
      autoReloadSettingsError(
        { thresholdMinor: 5_000, reloadMinor: 500, weeklyCapMinor: 10_000 },
        bounds,
      ),
    ).toMatch(/minimum/);
  });
});

describe('planAutoReload', () => {
  it('waits after checkout, even with credit already below the threshold', () => {
    expect(planAutoReload(state()).action).toBe('charge');
    expect(planAutoReload(state({ waitingToStart: true }))).toEqual({ action: 'wait' });
    expect(checkoutAutoReloadStart(new Date('2027-01-01T10:00:00Z'))).toEqual(
      new Date('2027-01-08T10:00:00Z'),
    );
  });

  it('charges the reload amount when credit drops below the threshold', () => {
    expect(planAutoReload(state())).toEqual({ action: 'charge', amountMinor: 20_000 });
  });

  it('waits while credit is at or above the threshold', () => {
    expect(planAutoReload(state({ availableMinor: 5_000 }))).toEqual({ action: 'wait' });
  });

  it('never passes the weekly maximum, counting charges still processing', () => {
    expect(planAutoReload(state({ spentLast7dMinor: 20_001 }))).toEqual({
      action: 'hold',
      reason: 'weekly_cap',
    });
    expect(planAutoReload(state({ spentLast7dMinor: 20_000 }))).toEqual({
      action: 'charge',
      amountMinor: 20_000,
    });
  });

  it('applies a lowered organization ceiling at once', () => {
    expect(
      planAutoReload(state({ bounds: { ...bounds, weeklyCapMaxMinor: 15_000 } })),
    ).toEqual({ action: 'hold', reason: 'weekly_cap' });
  });

  it('holds when the organization narrowed the top-up bounds since', () => {
    expect(
      planAutoReload(state({ bounds: { ...bounds, topUpMaxMinor: 10_000 } })),
    ).toEqual({ action: 'hold', reason: 'outside_limits' });
  });

  it('pauses after repeated failures', () => {
    expect(
      planAutoReload(state({ failuresSinceReset: AUTO_RELOAD_MAX_FAILURES })),
    ).toEqual({ action: 'hold', reason: 'paused' });
  });

  it('runs one charge at a time and at most the daily number of attempts', () => {
    expect(planAutoReload(state({ inFlight: true }))).toEqual({ action: 'wait' });
    expect(planAutoReload(state({ attemptsLast24h: 1 }))).toEqual({ action: 'wait' });
    expect(
      planAutoReload(
        state({ attemptsLast24h: 1, bounds: { ...bounds, maxReloadsPerDay: 2 } }),
      ),
    ).toEqual({ action: 'charge', amountMinor: 20_000 });
  });

  it('needs a saved card', () => {
    expect(planAutoReload(state({ hasCard: false }))).toEqual({
      action: 'hold',
      reason: 'no_card',
    });
  });
});
