import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  PriceTableVM,
  TutorCalendarVM,
  TutorPayRequestVM,
} from '@iconicedu/shared-types';

import {
  AvailabilityPanel,
  AwayTimesPanel,
  RatesPanel,
  TeachingScreen,
} from '@iconicedu/web/app/(app)/[orgSlug]/teaching/teaching-screen';
import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import type { TutorBookingApi } from '@iconicedu/web/lib/booking/tutor-booking.api';

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

function fakeApi(overrides: Partial<Record<keyof TutorBookingApi, unknown>> = {}) {
  return new Proxy(overrides, {
    get: (target, key: string) => {
      if (!(key in target)) target[key as keyof TutorBookingApi] = vi.fn();
      return target[key as keyof TutorBookingApi];
    },
  }) as unknown as TutorBookingApi & Record<string, ReturnType<typeof vi.fn>>;
}

const EMPTY = { Mon: [], Tue: [], Wed: [], Thu: [], Fri: [], Sat: [], Sun: [] };

const calendar: TutorCalendarVM = {
  timezone: 'UTC',
  weekStart: '2026-12-07',
  availability: { ...EMPTY, Mon: [9, 10] },
  busy: [
    {
      kind: 'lesson',
      startAt: '2026-12-07T10:00:00.000Z',
      endAt: '2026-12-07T11:00:00.000Z',
      title: 'Algebra with Maya',
      awayPeriodId: null,
    },
  ],
  busyHours: [{ date: '2026-12-07', day: 'Mon', hour: 10, kinds: ['lesson'] }],
};

beforeEach(() => vi.clearAllMocks());

describe('AvailabilityPanel', () => {
  it('shows existing classes as busy over the editable availability and saves through the API', async () => {
    const api = fakeApi({
      calendar: vi.fn().mockResolvedValue(calendar),
      saveAvailability: vi.fn().mockResolvedValue({
        availability: { ...EMPTY, Mon: [9, 10, 11] },
      }),
    });
    render(<AvailabilityPanel api={api} />);

    const busyHour = await screen.findByRole('button', { name: '10:00 (busy: Class)' });
    expect(busyHour).toHaveAttribute('data-busy', 'lesson');
    expect(screen.getByText(/Marked hours are taken this week/)).toBeInTheDocument();
    expect(screen.queryByText('Busy this week')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '11:00' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save availability' }));
    await waitFor(() =>
      expect(api.saveAvailability).toHaveBeenCalledWith(
        expect.objectContaining({ Mon: [9, 10, 11] }),
      ),
    );
    expect(await screen.findByText('Availability saved.')).toBeInTheDocument();
  });

  it('discards hours that are not saved', async () => {
    const api = fakeApi({ calendar: vi.fn().mockResolvedValue(calendar) });
    render(<AvailabilityPanel api={api} />);
    await userEvent.click(await screen.findByRole('button', { name: '11:00' }));
    expect(screen.getByRole('button', { name: '11:00' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.getByRole('button', { name: '11:00' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });
});

describe('AwayTimesPanel', () => {
  it('previews an away time and refuses to save while a family holds the time', async () => {
    const api = fakeApi({
      listAway: vi.fn().mockResolvedValue({ timezone: 'UTC', periods: [] }),
      previewAway: vi.fn().mockResolvedValue({
        startAt: '2027-01-04T00:00:00.000Z',
        endAt: '2027-01-05T00:00:00.000Z',
        timezone: 'UTC',
        affectedLessons: [],
        activeHolds: [
          { startAt: '2027-01-04T10:00:00.000Z', endAt: '2027-01-04T11:00:00.000Z' },
        ],
        canSave: false,
      }),
    });
    render(<AwayTimesPanel api={api} />);
    await screen.findByText('No upcoming away times.');
    await userEvent.click(screen.getByRole('button', { name: 'Add away time' }));

    await userEvent.type(screen.getByLabelText('First day'), '2027-01-04');
    await userEvent.type(screen.getByLabelText('Reason (optional, private)'), 'Trip');
    await userEvent.click(screen.getByRole('button', { name: 'Check this time' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('holding a time');
    expect(api.previewAway).toHaveBeenCalledWith({
      allDay: true,
      startDate: '2027-01-04',
      endDate: '2027-01-04',
      reason: 'Trip',
    });
    expect(screen.getByRole('button', { name: 'Add away time' })).toBeDisabled();
    // Another time has to be checked again.
    await userEvent.type(screen.getByLabelText('Reason (optional, private)'), 's');
    expect(screen.getByRole('button', { name: 'Check this time' })).toBeEnabled();
    expect(api.createAway).not.toHaveBeenCalled();
  });

  it('keeps booked classes, saves after the preview and lists the new period', async () => {
    const period = {
      id: 'away-1',
      allDay: false,
      timezone: 'UTC',
      startAt: '2027-01-04T09:00:00.000Z',
      endAt: '2027-01-04T12:00:00.000Z',
      startDate: '2027-01-04',
      endDate: '2027-01-04',
      startTime: '09:00',
      endTime: '12:00',
      reason: null,
    };
    const api = fakeApi({
      listAway: vi
        .fn()
        .mockResolvedValueOnce({ timezone: 'UTC', periods: [] })
        .mockResolvedValueOnce({ timezone: 'UTC', periods: [period] }),
      previewAway: vi.fn().mockResolvedValue({
        startAt: period.startAt,
        endAt: period.endAt,
        timezone: 'UTC',
        affectedLessons: [
          {
            title: 'Algebra with Maya',
            startAt: '2027-01-04T10:00:00.000Z',
            endAt: '2027-01-04T11:00:00.000Z',
          },
        ],
        activeHolds: [],
        canSave: true,
      }),
      createAway: vi.fn().mockResolvedValue(period),
    });
    render(<AwayTimesPanel api={api} />);
    await screen.findByText('No upcoming away times.');
    await userEvent.click(screen.getByRole('button', { name: 'Add away time' }));

    await userEvent.click(screen.getByLabelText('All day'));
    await userEvent.type(screen.getByLabelText('Start date'), '2027-01-04');
    await userEvent.type(screen.getByLabelText('Start time'), '09:00');
    await userEvent.type(screen.getByLabelText('End time'), '12:00');
    await userEvent.click(screen.getByRole('button', { name: 'Check this time' }));

    expect(
      await screen.findByText(/These booked classes stay booked/),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add away time' }));
    await waitFor(() =>
      expect(api.createAway).toHaveBeenCalledWith(
        expect.objectContaining({ allDay: false, startTime: '09:00', endTime: '12:00' }),
      ),
    );
    expect(await screen.findByText(/Jan 4, 2027, 09:00 to 12:00/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Away time added.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByRole('dialog', { name: 'Change away time' })).toBeInTheDocument();
    expect(screen.getByLabelText('Start time')).toHaveValue('09:00');
  });
});

describe('RatesPanel', () => {
  const table: PriceTableVM = {
    asOf: '2026-12-28',
    payCurrency: 'USD',
    academyCurrency: 'USD',
    familyCurrency: 'USD',
    familyCurrencies: [],
    showsFamilyPrices: false,
    gradeIds: ['grade_6'],
    subjects: [
      {
        subjectId: 'math',
        subject: 'Math',
        range: { minimumMinor: 3000, maximumMinor: 6000 },
        rows: [
          {
            gradeId: null,
            tutorPay: {
              current: { amountMinor: 4000, effectiveFrom: '2026-01-01' },
              upcoming: null,
            },
            tutorHourly: { amountMinor: 4000, source: 'tutor' },
          },
        ],
      },
    ],
  };
  const request: TutorPayRequestVM = {
    id: 'request-1',
    tutorProfileId: 'tutor-1',
    tutorDisplayName: 'Nimal',
    currency: 'USD',
    hourlyRateMinor: 4500,
    lines: [],
    needsReview: false,
    note: null,
    status: 'pending',
    createdAt: '2026-12-01T00:00:00.000Z',
    decidedAt: null,
    decisionReason: null,
    approvedCurrency: null,
    approvedHourlyRateMinor: null,
    approvedEffectiveMonth: null,
    billingCurrency: 'USD',
  };
  const ratesApi = (overrides: Parameters<typeof fakeApi>[0] = {}) =>
    fakeApi({
      priceTable: vi.fn().mockResolvedValue(table),
      priceTableClasses: vi.fn().mockResolvedValue([]),
      payRequest: vi.fn().mockResolvedValue(null),
      payOptions: vi.fn().mockResolvedValue({ ranges: [], canAsk: true }),
      askForPay: vi.fn().mockResolvedValue(request),
      ...overrides,
    });
  const ask = async () => {
    await userEvent.click(
      await screen.findByRole('button', { name: 'Ask for new rates' }),
    );
    return within(screen.getByRole('form', { name: 'Ask for new rates' }));
  };

  it('asks for a new rate inside the academy’s range, and says it waits for approval', async () => {
    const api = ratesApi();
    render(<RatesPanel api={api} />);
    const form = await ask();
    const rate = form.getByLabelText('Your rate (USD)');
    await userEvent.clear(rate);
    await userEvent.type(rate, '75');
    await userEvent.click(form.getByRole('button', { name: 'Send to the academy' }));
    expect(form.getByText(/Math pays \$30\.00 to \$60\.00 an hour/)).toBeVisible();
    expect(api.askForPay).not.toHaveBeenCalled();

    await userEvent.clear(rate);
    await userEvent.type(rate, '50');
    await userEvent.type(
      form.getByLabelText('Anything the academy should know?'),
      'Ten years teaching',
    );
    await userEvent.click(form.getByRole('button', { name: 'Send to the academy' }));
    await waitFor(() =>
      expect(api.askForPay).toHaveBeenCalledWith({
        currency: 'USD',
        lines: [{ subjectId: 'math', gradeIds: null, hourlyRateMinor: 5000 }],
        note: 'Ten years teaching',
      }),
    );
    expect(await screen.findByText(/Sent to the academy/)).toBeInTheDocument();
  });

  it('says so when the academy accepts the rate at once', async () => {
    const api = ratesApi({
      askForPay: vi.fn().mockResolvedValue({ ...request, status: 'approved' }),
    });
    render(<RatesPanel api={api} />);
    const form = await ask();
    const rate = form.getByLabelText('Your rate (USD)');
    await userEvent.clear(rate);
    await userEvent.type(rate, '50');
    await userEvent.click(form.getByRole('button', { name: 'Send to the academy' }));
    expect(await screen.findByText(/Your new rates are set/)).toBeInTheDocument();
  });

  it('shows where the pay asked for stands', async () => {
    const api = ratesApi({
      payRequest: vi.fn().mockResolvedValue({
        ...request,
        status: 'declined',
        decisionReason: 'Above the range for Math',
      }),
    });
    render(<RatesPanel api={api} />);
    expect(await screen.findByLabelText('Your pay request')).toHaveTextContent(
      'Your request to be paid $45.00 an hour was declined: Above the range for Math.',
    );
  });

  it('hides asking when the academy sets rates', async () => {
    const api = ratesApi({
      payOptions: vi.fn().mockResolvedValue({ ranges: [], canAsk: false }),
    });
    render(<RatesPanel api={api} />);
    expect(await screen.findByText(/The academy sets tutors’ rates/)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Ask for new rates' }),
    ).not.toBeInTheDocument();
  });

  it('lists what each class pays, to read only', async () => {
    const api = ratesApi({
      priceTableClasses: vi.fn().mockResolvedValue([
        {
          classroomId: 'class-a',
          classroom: 'Maya · Algebra',
          subjectId: 'math',
          gradeIds: ['grade_6'],
          tutorHourlyMinor: 5500,
        },
        {
          classroomId: 'class-b',
          classroom: 'Noah · Algebra',
          subjectId: 'math',
          gradeIds: [null],
          tutorHourlyMinor: null,
        },
      ]),
    });
    render(<RatesPanel api={api} />);
    const group = within(await screen.findByRole('group', { name: 'Your classes' }));
    expect(group.getByText('$55.00 an hour')).toBeInTheDocument();
    expect(group.getByText('No rate set yet')).toBeInTheDocument();
    expect(group.queryByRole('button')).not.toBeInTheDocument();
  });

  it('opens on Rates from a rate notice', async () => {
    render(<TeachingScreen orgId="org-1" api={ratesApi()} tab="rates" />);
    expect(await screen.findByRole('region', { name: 'Your rates' })).toBeInTheDocument();
  });

  it('opens Availability from a link to the removed Lessons page', async () => {
    const api = fakeApi({ calendar: vi.fn().mockResolvedValue(calendar) });
    render(<TeachingScreen orgId="org-1" api={api} tab="lessons" />);
    expect(await screen.findByText('Hours families can book')).toBeInTheDocument();
  });

  it('reports an API refusal', async () => {
    const api = ratesApi({
      priceTable: vi
        .fn()
        .mockRejectedValue(new ApiHttpError(403, 'Active tutor account required')),
    });
    render(<RatesPanel api={api} />);
    expect(await screen.findByText('Active tutor account required')).toBeInTheDocument();
  });
});
