'use client';

import { usePathname, useRouter } from 'next/navigation';
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import type { ReportMetricVM, ReportVM } from '@iconicedu/shared-types';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { AdminNativeSelect } from '@iconicedu/web/components/admin/admin-form';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { downloadFile } from '@iconicedu/web/lib/billing/billing-staff-area.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

import { ReportChart } from './report-chart';
import { formatDate, formatValue, metricChange } from './report-format';
import {
  metricGridClass,
  reportQueryString,
  type ReportPageQuery,
} from './report-sections';
import { ReportTable } from './report-table';

const CHANGE_ICONS = { up: ArrowUpRight, down: ArrowDownRight, same: Minus };
const CHANGE_WORDS = { up: 'Up', down: 'Down', same: '' };

function Metric({
  metric,
  currency,
}: {
  metric: ReportMetricVM;
  currency: string | null;
}) {
  const change = metricChange(metric);
  const Icon = change ? CHANGE_ICONS[change.direction] : null;
  return (
    <div className="flex min-w-0 flex-col rounded-xl border bg-card px-4 py-4 sm:px-5">
      <dt className="text-sm text-muted-foreground">{metric.label}</dt>
      <dd className="mt-1 text-xl font-semibold sm:text-2xl tracking-tight [overflow-wrap:anywhere]">
        {formatValue(metric.value, metric.format, currency)}
      </dd>
      {change && Icon && (
        <dd
          className={cn(
            'mt-1 flex items-center gap-1 text-xs font-medium',
            change.tone === 'good' && 'text-success',
            change.tone === 'bad' && 'text-destructive',
            change.tone === 'neutral' && 'text-muted-foreground',
          )}
        >
          <Icon aria-hidden className="size-3.5 shrink-0" />
          <span>
            <span className="sr-only">{CHANGE_WORDS[change.direction]} </span>
            {change.text}
          </span>
        </dd>
      )}
      <dd className="mt-1 text-xs text-muted-foreground">{metric.hint}</dd>
    </div>
  );
}

export function ReportView({
  orgId,
  data,
  query,
  canExport,
}: {
  orgId: string;
  data: ReportVM;
  query: ReportPageQuery;
  canExport: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname() ?? '';
  const { currency } = data;

  async function exportTable(tableId: string) {
    const csv = await createApiClient(createSupabaseBrowserClient()).getText(
      `/orgs/${encodeURIComponent(orgId)}/reports/${data.report}/tables/${encodeURIComponent(tableId)}/csv`,
      // The dates on screen, so a page left open overnight exports what it shows.
      { from: data.from, to: data.to, currency: currency ?? undefined },
      { cache: 'no-store' },
    );
    const suffix = currency ? `-${currency}` : '';
    downloadFile(
      csv,
      `${data.report}-${tableId}-${data.from}-to-${data.to}${suffix}.csv`,
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
        <p>
          <span className="font-medium text-foreground">
            {formatDate(data.from)} – {formatDate(data.to)}
          </span>
          , compared with {formatDate(data.previousFrom)} – {formatDate(data.previousTo)}.
          Times are in {data.timezone.replace(/_/g, ' ')}.
          {data.bucket !== 'day' &&
            ` Charts go by ${data.bucket}, so the first and last may be part ${data.bucket}s.`}
        </p>
        {data.currencies.length > 1 && currency && (
          <AdminNativeSelect
            aria-label="Currency"
            className="w-24"
            value={currency}
            onChange={(event) =>
              router.push(
                `${pathname}?${reportQueryString({ ...query, currency: event.target.value })}`,
                { scroll: false },
              )
            }
          >
            {data.currencies.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </AdminNativeSelect>
        )}
      </div>

      <dl className={metricGridClass(data.metrics.length)}>
        {data.metrics.map((metric) => (
          <Metric key={metric.key} metric={metric} currency={currency} />
        ))}
      </dl>

      <div className="grid gap-4 lg:grid-cols-2">
        {data.charts.map((chart, index) => (
          <ReportChart
            key={chart.id}
            chart={chart}
            bucket={data.bucket}
            currency={currency}
            // The lead chart takes the full width, and so does one left on its own.
            className={cn(
              (index === 0 ||
                (index === data.charts.length - 1 && data.charts.length % 2 === 0)) &&
                'lg:col-span-2',
            )}
          />
        ))}
      </div>

      {data.tables.map((table) => (
        <ReportTable
          key={table.id}
          table={table}
          currency={currency}
          onExport={canExport ? () => exportTable(table.id) : undefined}
        />
      ))}
    </div>
  );
}
