import { toUtcFromLocal } from '@iconicedu/utils';
import {
  cutSeries,
  firstDateOf,
  firstMovedSession,
  isCancelled,
  moveSeries,
  nextSessionDate,
  startsAt,
  type WeeklySeries,
} from './series-edit';

const NY = 'America/New_York';
const at = (date: string, time = '09:00', timezone = NY) =>
  toUtcFromLocal(date, time, timezone)!;
const exception = (date: string) => ({
  occurrence_key: at(date),
  reason: 'Holiday',
  suppress_notifications: null,
});
const override = (date: string, movedTo: string) => ({
  occurrence_key: at(date),
  patch: { startAt: movedTo },
  suppress_notifications: null,
});

// 2 Dec 2037 is a Wednesday; the class meets on Wednesdays at 9:00 in New York.
const weekly = (changes: Partial<WeeklySeries> = {}): WeeklySeries => ({
  startAt: at('2037-12-02'),
  timezone: NY,
  weekday: 'WE',
  interval: 1,
  until: null,
  count: null,
  exceptions: [],
  overrides: [],
  ...changes,
});
const tuesday = new Date(at('2037-12-15', '10:00'));

describe('firstDateOf', () => {
  it('is the first matching weekday on or after the start', () => {
    expect(firstDateOf(weekly())).toBe('2037-12-02');
    expect(firstDateOf(weekly({ weekday: 'MO' }))).toBe('2037-12-07');
  });

  it('is null when the series ends before its first session', () => {
    expect(firstDateOf(weekly({ until: at('2037-12-01') }))).toBeNull();
  });
});

describe('startsAt', () => {
  it('keeps the local time when the clocks change', () => {
    const series = weekly({ startAt: at('2037-03-04') });
    expect(startsAt(series, '2037-03-04')).toBe('2037-03-04T14:00:00.000Z');
    expect(startsAt(series, '2037-03-11')).toBe('2037-03-11T13:00:00.000Z');
  });

  it('follows a session that was moved', () => {
    const moved = at('2037-12-17', '15:00');
    expect(
      startsAt(weekly({ overrides: [override('2037-12-16', moved)] }), '2037-12-16'),
    ).toBe(moved);
  });
});

describe('nextSessionDate', () => {
  it('is the first session that has not started', () => {
    expect(nextSessionDate(weekly(), tuesday)).toBe('2037-12-16');
    expect(nextSessionDate(weekly(), new Date(at('2037-12-16')))).toBe('2037-12-23');
  });

  it('skips a cancelled session, and one moved up that was already held', () => {
    expect(
      nextSessionDate(weekly({ exceptions: [exception('2037-12-16')] }), tuesday),
    ).toBe('2037-12-23');
    expect(
      nextSessionDate(
        weekly({ overrides: [override('2037-12-16', at('2037-12-14'))] }),
        tuesday,
      ),
    ).toBe('2037-12-23');
  });

  it('still finds a past session that was moved to a later time', () => {
    expect(
      nextSessionDate(
        weekly({ overrides: [override('2037-12-09', at('2037-12-18'))] }),
        tuesday,
      ),
    ).toBe('2037-12-09');
  });

  it('is null once the series is over, by date or by count', () => {
    expect(nextSessionDate(weekly({ until: at('2037-12-10') }), tuesday)).toBeNull();
    expect(nextSessionDate(weekly({ count: 2 }), tuesday)).toBeNull();
  });

  it('does not let a cancelled session use up the count', () => {
    expect(
      nextSessionDate(
        weekly({ count: 2, exceptions: [exception('2037-12-09')] }),
        tuesday,
      ),
    ).toBe('2037-12-16');
  });

  it('keeps a fortnightly series in its own weeks', () => {
    expect(nextSessionDate(weekly({ interval: 2 }), new Date(at('2037-12-17')))).toBe(
      '2037-12-30',
    );
  });
});

describe('isCancelled', () => {
  it('compares by the local date of the session', () => {
    const series = weekly({ exceptions: [exception('2037-12-16')] });
    expect(isCancelled(series, '2037-12-16')).toBe(true);
    expect(isCancelled(series, '2037-12-23')).toBe(false);
  });
});

describe('cutSeries', () => {
  it('ends the series the day before and keeps only earlier one-off changes', () => {
    const cut = cutSeries(
      weekly({
        exceptions: [exception('2037-12-09'), exception('2037-12-16')],
        overrides: [override('2037-12-23', at('2037-12-24'))],
      }),
      '2037-12-16',
    );
    expect(cut).toMatchObject({
      wholeSeries: false,
      until: at('2037-12-15', '23:59'),
      from: at('2037-12-16', '00:00'),
      keptOverrides: [],
    });
    expect(cut.keptExceptions).toEqual([exception('2037-12-09')]);
  });

  it('is the whole series when cut at its first session', () => {
    expect(cutSeries(weekly(), '2037-12-02').wholeSeries).toBe(true);
  });
});

describe('moveSeries', () => {
  const move = (series: WeeklySeries, newStartAt: string, extra = {}) =>
    moveSeries(series, {
      date: '2037-12-16',
      newStartAt,
      newTimezone: NY,
      carryOneOffs: true,
      ...extra,
    });

  it('carries cancelled and moved sessions to the new time on the same dates', () => {
    const result = move(
      weekly({
        exceptions: [exception('2037-12-09'), exception('2037-12-23')],
        overrides: [override('2037-12-30', at('2037-12-31'))],
      }),
      at('2037-12-16', '10:00'),
    );
    expect(result.carriedExceptions).toEqual([
      { ...exception('2037-12-23'), occurrence_key: at('2037-12-23', '10:00') },
    ]);
    expect(result.carriedOverrides).toEqual([
      {
        ...override('2037-12-30', at('2037-12-31')),
        occurrence_key: at('2037-12-30', '10:00'),
      },
    ]);
    expect(result).toMatchObject({ droppedExceptionCount: 0, droppedOverrideCount: 0 });
  });

  it('counts later one-off changes as dropped on a new weekday', () => {
    expect(
      move(
        weekly({
          exceptions: [exception('2037-12-09'), exception('2037-12-23')],
          overrides: [override('2037-12-30', at('2037-12-31'))],
        }),
        at('2037-12-17'),
      ),
    ).toMatchObject({
      carriedExceptions: [],
      carriedOverrides: [],
      droppedExceptionCount: 1,
      droppedOverrideCount: 1,
    });
  });

  it('replaces the edited session’s own earlier move without counting it', () => {
    expect(
      move(
        weekly({ overrides: [override('2037-12-16', at('2037-12-18'))] }),
        at('2037-12-17'),
        { editedDate: '2037-12-16' },
      ),
    ).toMatchObject({ carriedOverrides: [], droppedOverrideCount: 0 });
  });

  it('allows an earlier day of the same week, but not an earlier session’s day', () => {
    expect(() => move(weekly(), at('2037-12-14'))).not.toThrow();
    expect(() => move(weekly(), at('2037-12-09'))).toThrow(
      'on or before an earlier session',
    );
  });

  it('refuses a day after the series ends', () => {
    expect(() =>
      move(weekly({ until: at('2037-12-16', '23:59') }), at('2037-12-17')),
    ).toThrow('after this series ends');
  });

  it('leaves the moved series the sessions that were not held yet', () => {
    expect(move(weekly({ count: 5 }), at('2037-12-17')).count).toBe(3);
    // The cancelled one did not use up the count.
    expect(
      move(weekly({ count: 5, exceptions: [exception('2037-12-09')] }), at('2037-12-17'))
        .count,
    ).toBe(4);
    expect(move(weekly(), at('2037-12-17')).count).toBeNull();
  });
});

describe('firstMovedSession', () => {
  const first = (changes: Partial<Parameters<typeof firstMovedSession>[1]>) =>
    firstMovedSession(weekly(), {
      nextDate: '2037-12-16',
      editedDate: '2037-12-23',
      newStartAt: at('2037-12-24', '11:00'),
      newEndAt: at('2037-12-24', '12:30'),
      newTimezone: NY,
      now: tuesday,
      ...changes,
    });

  it('shifts the next session by as much as the edited one, with its new length', () => {
    expect(first({})).toEqual({
      startAt: at('2037-12-17', '11:00'),
      endAt: at('2037-12-17', '12:30'),
    });
  });

  it('starts a week later when this week’s new day has passed', () => {
    expect(
      first({ newStartAt: at('2037-12-21'), newEndAt: at('2037-12-21', '10:00') })
        .startAt,
    ).toBe(at('2037-12-21'));
  });

  it('shifts by weekday when no single session was edited', () => {
    expect(
      first({
        editedDate: null,
        newStartAt: at('2037-12-04'),
        newEndAt: at('2037-12-04', '10:00'),
      }).startAt,
    ).toBe(at('2037-12-18'));
  });
});
