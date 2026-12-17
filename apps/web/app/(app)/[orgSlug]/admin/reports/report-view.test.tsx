import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { REPORT_IDS, type ReportVM } from '@iconicedu/shared-types';

import { ReportRangeBar } from './report-range-bar';
import { ReportSkeleton } from './report-skeleton';
import { ReportView } from './report-view';

const { push, getText, downloadFile } = vi.hoisted(() => ({
  push: vi.fn(),
  getText: vi.fn(),
  downloadFile: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => '/i/admin/reports/finance',
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ getText }),
}));
vi.mock('@iconicedu/web/lib/billing/billing-staff-area.api', () => ({ downloadFile }));

const DATA: ReportVM = {
  report: 'finance',
  from: '2026-12-01',
  to: '2026-12-16',
  previousFrom: '2026-11-15',
  previousTo: '2026-11-30',
  timezone: 'America/New_York',
  bucket: 'day',
  currency: 'USD',
  currencies: ['CAD', 'USD'],
  metrics: [
    {
      key: 'collected',
      label: 'Collected',
      format: 'money',
      value: 15000,
      previous: 10000,
      better: 'up',
      hint: 'Payments received',
    },
  ],
  charts: [
    {
      id: 'money-in',
      kind: 'columns',
      title: 'Collected and refunded',
      description: 'Money in.',
      format: 'money',
      series: [
        { key: 'collected', label: 'Collected' },
        { key: 'refunded', label: 'Refunded' },
      ],
      points: [
        {
          key: '2026-12-01',
          label: '2026-12-01',
          values: { collected: 5000, refunded: 0 },
        },
      ],
    },
    {
      id: 'by-subject',
      kind: 'bars',
      title: 'Revenue by subject',
      description: 'Before tax.',
      format: 'money',
      series: [{ key: 'revenue', label: 'Revenue' }],
      points: [{ key: 'm', label: 'Math', values: { revenue: 5000 } }],
    },
    {
      id: 'busy',
      kind: 'heatmap',
      title: 'Busiest times',
      description: 'Sessions.',
      format: 'count',
      cells: [
        { day: 0, hour: 9, value: 2 },
        { day: 6, hour: 11, value: 7 },
      ],
    },
    {
      id: 'unpaid',
      kind: 'bars',
      title: 'Unpaid',
      description: 'By age.',
      format: 'money',
      series: [{ key: 'unpaid', label: 'Unpaid' }],
      points: [],
    },
  ],
  tables: [
    {
      id: 'families',
      title: 'By family',
      columns: [
        { key: 'name', label: 'Family', format: 'text' },
        { key: 'revenue', label: 'Revenue', format: 'money' },
      ],
      rows: [
        ['Bell', 100],
        ['Abel', null],
        ['Cole', 900],
        ...Array.from({ length: 9 }, (_, index) => [`Zed ${index}`, 50]),
      ] as Array<[string, number | null]>,
    },
  ],
};

const view = (canExport = true) =>
  render(
    <ReportView
      orgId="org-1"
      data={DATA}
      query={{ range: 'this_month' }}
      canExport={canExport}
    />,
  );

beforeEach(() => vi.clearAllMocks());

describe('ReportView', () => {
  it('shows each figure with its change in words and the period it covers', () => {
    view();
    expect(screen.getByText('$150.00')).toBeInTheDocument();
    expect(screen.getByText(/^Up$/).parentElement).toHaveTextContent('Up 50%');
    expect(screen.getByText('Dec 1, 2026 – Dec 16, 2026')).toBeInTheDocument();
    expect(screen.getByText(/Times are in America\/New York/)).toBeInTheDocument();
  });

  it('offers every chart’s numbers without hovering', () => {
    view();
    expect(screen.getByText('Math').parentElement).toHaveTextContent('$50.00');
    const busy = screen.getByRole('table', { name: 'Busiest times' });
    expect(within(busy).getByRole('row', { name: /11am/ })).toHaveTextContent('7');
    fireEvent.click(screen.getByRole('button', { name: 'Show table' }));
    const table = screen.getByRole('table', { name: 'Collected and refunded' });
    expect(within(table).getByRole('row', { name: /Dec 1/ })).toHaveTextContent('$50.00');
  });

  it('says so when a chart has nothing in it', () => {
    view();
    expect(screen.getByRole('region', { name: 'Unpaid' })).toHaveTextContent(
      'Nothing to show for this period.',
    );
  });

  it('sorts a table with missing values last, and shows ten rows at first', () => {
    view();
    const table = screen.getByRole('table', { name: 'By family' });
    const names = () =>
      within(table)
        .getAllByRole('row')
        .slice(1)
        .map((row) => within(row).getAllByRole('cell')[0]!.textContent);
    expect(names()).toHaveLength(10);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 12 rows' }));
    fireEvent.click(within(table).getByRole('button', { name: 'Revenue' }));
    expect(names().slice(0, 2)).toEqual(['Cole', 'Bell']);
    expect(names().at(-1)).toBe('Abel');
    fireEvent.click(within(table).getByRole('button', { name: 'Revenue' }));
    expect(names().at(-1)).toBe('Abel');
    expect(within(table).getByRole('columnheader', { name: 'Revenue' })).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
  });

  it('exports the dates on screen, and reports a failure', async () => {
    getText.mockResolvedValueOnce('csv').mockRejectedValueOnce(new Error('Not allowed'));
    view();
    const button = screen.getByRole('button', { name: 'Export By family as CSV' });
    fireEvent.click(button);
    await waitFor(() =>
      expect(downloadFile).toHaveBeenCalledWith(
        'csv',
        'finance-families-2026-12-01-to-2026-12-16-USD.csv',
      ),
    );
    expect(getText).toHaveBeenCalledWith(
      '/orgs/org-1/reports/finance/tables/families/csv',
      { from: '2026-12-01', to: '2026-12-16', currency: 'USD' },
      { cache: 'no-store' },
    );
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('Not allowed');
  });

  it('hides export without the permission', () => {
    view(false);
    expect(screen.queryByRole('button', { name: /Export/ })).not.toBeInTheDocument();
  });

  it('keeps the period when the currency changes', () => {
    view();
    fireEvent.change(screen.getByRole('combobox', { name: 'Currency' }), {
      target: { value: 'CAD' },
    });
    expect(push).toHaveBeenCalledWith(
      '/i/admin/reports/finance?range=this_month&currency=CAD',
      { scroll: false },
    );
  });
});

describe('ReportRangeBar', () => {
  it('marks the period in use and opens chosen dates', () => {
    render(<ReportRangeBar query={{ range: '90d', currency: 'CAD' }} />);
    expect(screen.getByRole('link', { name: '90 days' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    expect(screen.getByRole('link', { name: 'Last month' })).toHaveAttribute(
      'href',
      '/i/admin/reports/finance?range=last_month&currency=CAD',
    );
    fireEvent.change(screen.getByLabelText('First day'), {
      target: { value: '2026-01-01' },
    });
    fireEvent.change(screen.getByLabelText('Last day'), {
      target: { value: '2026-02-01' },
    });
    fireEvent.submit(screen.getByRole('form', { name: 'Choose dates' }));
    expect(push).toHaveBeenCalledWith(
      '/i/admin/reports/finance?from=2026-01-01&to=2026-02-01&currency=CAD',
    );
  });
});

it.each(REPORT_IDS)('announces the %s report while it loads', (report) => {
  render(<ReportSkeleton report={report} />);
  expect(screen.getByRole('status')).toHaveTextContent('Loading the report…');
});
