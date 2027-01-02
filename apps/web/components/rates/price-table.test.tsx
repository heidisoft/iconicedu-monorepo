import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type {
  PriceTableClassVM,
  PriceTableRowVM,
  PriceTableVM,
} from '@iconicedu/shared-types';
import { PriceTable, priceTableSavedMessage } from './price-table';

const none = { current: null, upcoming: null };
const everyGrade: PriceTableRowVM = {
  gradeId: null,
  tutorPay: none,
  tutorHourly: { amountMinor: 200_000, source: 'subject' },
  familyPricing: none,
  hourlyPrice: {
    familyMinor: 1000,
    tutorPayMinor: 625,
    marginMinor: 375,
    source: 'subject_family_price',
    payCurrency: 'LKR',
    tutorPayLocalMinor: 200_000,
    rate: '320',
  },
};
const middle = (gradeId: string): PriceTableRowVM => ({
  gradeId,
  tutorPay: {
    current: { amountMinor: 240_000, effectiveFrom: '2026-12-01' },
    upcoming: null,
  },
  tutorHourly: { amountMinor: 240_000, source: 'tutor' },
  familyPricing: {
    current: { method: 'fixed_rate', amount: 1500, effectiveFrom: '2026-12-01' },
    upcoming: null,
  },
  hourlyPrice: {
    familyMinor: 1500,
    tutorPayMinor: 750,
    marginMinor: 750,
    source: 'tutor_subject_family_price',
    payCurrency: 'LKR',
    tutorPayLocalMinor: 240_000,
    rate: '320',
  },
});
const table: PriceTableVM = {
  asOf: '2026-12-28',
  payCurrency: 'LKR',
  academyCurrency: 'USD',
  familyCurrency: 'USD',
  familyCurrencies: ['USD', 'AUD'],
  showsFamilyPrices: true,
  gradeIds: [],
  subjects: [
    {
      subjectId: 'math',
      subject: 'Math',
      range: { minimumMinor: 100_000, maximumMinor: 400_000 },
      rows: [everyGrade, middle('grade_6'), middle('grade_7'), middle('grade_8')],
    },
  ],
};
const room = (change: Partial<PriceTableClassVM>): PriceTableClassVM => ({
  classroomId: 'room-mia',
  classroom: 'Mia · Math',
  subjectId: 'math',
  gradeIds: ['grade_7'],
  tutorHourlyMinor: 240_000,
  families: [{ currency: 'USD', hourlyMinor: 1500, count: 1 }],
  margin: { currency: 'USD', amountMinor: 750, exchangeRate: '320' },
  ...change,
});

function open(
  props: Partial<React.ComponentProps<typeof PriceTable>> = {},
  classes: PriceTableClassVM[] = [],
) {
  const onSave = vi.fn().mockResolvedValue(true);
  const onCurrency = vi.fn();
  render(
    <PriceTable
      table={table}
      canEdit
      busy={false}
      onSave={onSave}
      onCurrency={onCurrency}
      loadClasses={async () => classes}
      classHref={(id) => `/acme/admin/classrooms/${id}`}
      {...props}
    />,
  );
  return { onSave, onCurrency };
}
const edit = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Edit prices' }));
  return within(await screen.findByRole('form', { name: 'Edit prices' }));
};
const retype = async (field: HTMLElement, value: string) => {
  await userEvent.clear(field);
  if (value) await userEvent.type(field, value);
};
const save = async () => {
  await userEvent.type(screen.getByLabelText(/^Reason/), 'New year');
  await userEvent.click(screen.getByRole('button', { name: 'Save prices' }));
};

describe('PriceTable (ADR-043)', () => {
  it('joins grades with the same prices, and says where a usual price comes from', () => {
    open();
    const math = within(screen.getByRole('region', { name: 'Math' }));
    const range = within(
      math.getByText('Middle school (Grade 6 to Grade 8)').closest('li')!,
    );
    expect(range.getByText(/2,400\.00/)).toBeVisible();
    expect(range.getByText('$15.00')).toBeVisible();
    expect(range.getByText('$7.50')).toBeVisible();
    const all = within(math.getByText('All grades').closest('li')!);
    expect(all.getByText('Subject default')).toBeVisible();
    expect(all.getByText("Subject's price")).toBeVisible();
    expect(
      math.getByText(/Tutor range: .*1,000\.00 to .*4,000\.00 an hour/),
    ).toBeVisible();
  });

  it('adds elementary prices in one tap and saves both amounts for every grade', async () => {
    const { onSave } = open();
    const form = await edit();
    await userEvent.click(
      form.getByRole('button', { name: 'Add a price for some grades' }),
    );
    // Starts on the first range without a price.
    const added = within(form.getByRole('group', { name: 'Math, new grades' }));
    expect(added.getByRole('button', { name: 'Elementary' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await userEvent.type(added.getByLabelText('Tutor is paid (LKR)'), '1920');
    await userEvent.type(added.getByLabelText('Family pays (USD)'), '12');
    expect(
      added.getByText('Family pays $12.00, tutor gets about $6.00, academy keeps $6.00.'),
    ).toBeVisible();
    await save();
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0]![0]).toMatchObject({
      payCurrency: 'LKR',
      familyCurrency: 'USD',
      reason: 'New year',
      rows: [
        {
          subjectId: 'math',
          gradeIds: [
            'kindergarten',
            'grade_1',
            'grade_2',
            'grade_3',
            'grade_4',
            'grade_5',
          ],
          tutorPayMinor: 192_000,
          familyPricing: { method: 'fixed_rate', amount: 1200 },
        },
      ],
    });
  });

  it('saves only what changed, warns about a loss, and empties to the usual price', async () => {
    const { onSave } = open();
    const form = await edit();
    const range = within(form.getByRole('group', { name: /Middle school/ }));
    await retype(range.getByLabelText('Family pays (USD)'), '5');
    expect(range.getByText(/academy loses \$2\.50/)).toBeVisible();
    await retype(range.getByLabelText('Family pays (USD)'), '');
    await save();
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0]![0].rows).toEqual([
      {
        subjectId: 'math',
        gradeIds: ['grade_6', 'grade_7', 'grade_8'],
        familyPricing: { method: 'none', amount: 0 },
      },
    ]);
  });

  it('prices from the tutor’s rate plus a percentage', async () => {
    const { onSave } = open();
    const form = await edit();
    const all = within(form.getByRole('group', { name: 'Math, All grades' }));
    await userEvent.selectOptions(all.getByLabelText('Priced as'), 'plus_percent');
    await userEvent.type(all.getByLabelText('Tutor’s rate plus (%)'), '20');
    expect(all.getByText(/Family pays \$7\.50/)).toBeVisible();
    await save();
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0]![0].rows[0].familyPricing).toEqual({
      method: 'plus_percent',
      amount: 2000,
    });
  });

  it('removes a grade’s own prices', async () => {
    const { onSave } = open();
    const form = await edit();
    await userEvent.click(form.getByRole('button', { name: 'Remove' }));
    await save();
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0]![0].rows).toEqual([
      {
        subjectId: 'math',
        gradeIds: ['grade_6', 'grade_7', 'grade_8'],
        tutorPayMinor: 0,
        familyPricing: { method: 'none', amount: 0 },
      },
    ]);
  });

  it('refuses nothing changed, and amounts it can’t read', async () => {
    const { onSave } = open();
    const form = await edit();
    await save();
    expect(form.getByText('Change at least one price first.')).toBeVisible();
    await userEvent.type(form.getAllByLabelText('Tutor is paid (LKR)')[0]!, 'lots');
    await userEvent.click(form.getByRole('button', { name: 'Save prices' }));
    expect(form.getByText('Enter amounts like 45.00.')).toBeVisible();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('keeps existing classes by default, and changes the ones staff tick', async () => {
    const { onSave } = open({}, [
      room({}),
      room({
        classroomId: 'room-leo',
        classroom: 'Leo · Math',
        margin: { currency: 'USD', amountMinor: 100, exchangeRate: '320' },
      }),
      room({ classroomId: 'room-k', classroom: 'Kai · Math', gradeIds: ['grade_2'] }),
      room({
        classroomId: 'room-mixed',
        classroom: 'Group',
        gradeIds: ['grade_7', 'grade_2'],
      }),
    ]);
    const form = await edit();
    const range = within(form.getByRole('group', { name: /Middle school/ }));
    await retype(range.getByLabelText('Tutor is paid (LKR)'), '3040');
    expect(form.getByText('3 classes keep their prices.')).toBeVisible();
    await userEvent.click(form.getByLabelText('Also these classes'));
    // Another grade's class isn't listed, and a mixed one is changed on its own page.
    expect(form.queryByLabelText('Kai · Math')).toBeNull();
    expect(form.getByLabelText('Group')).toBeDisabled();
    expect(form.getByRole('link', { name: /class’s page/ })).toHaveAttribute(
      'href',
      '/acme/admin/classrooms/room-mixed',
    );
    // 640 rupees more is $2, and the academy keeps only $1 of Leo's class.
    expect(form.getByText('The academy would lose $1.00 an hour.')).toBeVisible();
    await userEvent.click(form.getByLabelText('Leo · Math'));
    await save();
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0]![0]).toMatchObject({
      classroomIds: ['room-mia'],
      rows: [{ tutorPayMinor: 304_000 }],
    });
  });

  it('switches the currency families pay in, and hides their side when it is not sent', async () => {
    const { onCurrency } = open();
    await userEvent.selectOptions(screen.getByLabelText('Family prices in'), 'AUD');
    expect(onCurrency).toHaveBeenCalledWith({ familyCurrency: 'AUD' });
  });

  it('lets a tutor ask for a grade range, and nothing they haven’t priced', async () => {
    const { onSave } = open({
      asking: true,
      table: { ...table, showsFamilyPrices: false },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Ask for new rates' }));
    const form = within(screen.getByRole('form', { name: 'Ask for new rates' }));
    expect(form.queryByLabelText(/Family pays/)).not.toBeInTheDocument();
    expect(form.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
    await userEvent.click(
      form.getByRole('button', { name: 'Add a rate for some grades' }),
    );
    await userEvent.type(form.getAllByLabelText('Your rate (LKR)').at(-1)!, '5000');
    await userEvent.click(form.getByRole('button', { name: 'Send to the academy' }));
    expect(form.getByText(/Enter a rate in that range/)).toBeVisible();
    await retype(form.getAllByLabelText('Your rate (LKR)').at(-1)!, '3000');
    await userEvent.click(form.getByRole('button', { name: 'Send to the academy' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0]![0].rows).toEqual([
      expect.objectContaining({ subjectId: 'math', tutorPayMinor: 300_000 }),
    ]);
  });

  it('shows no family prices to readers who may not see them', async () => {
    const strip = ({
      gradeId,
      tutorPay,
      tutorHourly,
    }: PriceTableRowVM): PriceTableRowVM => ({ gradeId, tutorPay, tutorHourly });
    open({
      canEdit: false,
      table: {
        ...table,
        showsFamilyPrices: false,
        subjects: table.subjects.map((subject) => ({
          ...subject,
          rows: subject.rows.map(strip),
        })),
      },
    });
    expect(screen.getAllByText('Tutor is paid').length).toBeGreaterThan(0);
    expect(screen.queryByText('Family pays')).toBeNull();
    expect(screen.queryByText('Academy keeps')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit prices' })).toBeNull();
  });
});

it('says when classes start later because the family gets notice', () => {
  expect(priceTableSavedMessage('2027-01-01', { saved: 1, classes: [] })).toBe(
    'Saved. New bookings use these prices from 2027-01-01.',
  );
  expect(
    priceTableSavedMessage('2027-01-01', {
      saved: 1,
      classes: [
        { classroomId: 'a', effectiveFrom: '2027-01-01' },
        { classroomId: 'b', effectiveFrom: '2027-01-31' },
      ],
    }),
  ).toBe(
    "Saved. New bookings use these prices from 2027-01-01. 2 classes change too; 1 of them from 2027-01-31, after the family's notice.",
  );
});
