'use client';

import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';
import type { ReportBucket, ReportChartVM } from '@iconicedu/shared-types';
import {
  Button,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  type ChartConfig,
} from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';

import { ADMIN_TABLE_CLASS } from '@iconicedu/web/components/admin/admin-table';

import { formatAxis, formatBucket, formatValue } from './report-format';

type TrendChart = Extract<ReportChartVM, { kind: 'stacked' | 'columns' | 'line' }>;
type BarsChart = Extract<ReportChartVM, { kind: 'bars' }>;
type HeatmapChart = Extract<ReportChartVM, { kind: 'heatmap' }>;

/** Series colours in a fixed order: they follow the series, never its size. */
const SERIES_COLORS = ['var(--data-1)', 'var(--data-2)', 'var(--data-3)'];

const isTrend = (chart: ReportChartVM): chart is TrendChart =>
  chart.kind === 'stacked' || chart.kind === 'columns' || chart.kind === 'line';

function isEmpty(chart: ReportChartVM) {
  if (chart.kind === 'heatmap') return chart.cells.length === 0;
  return chart.points.every(({ values }) =>
    Object.values(values).every((value) => !value),
  );
}

export function ReportChart({
  chart,
  bucket,
  currency,
  className,
}: {
  chart: ReportChartVM;
  bucket: ReportBucket;
  currency: string | null;
  className?: string;
}) {
  const [asTable, setAsTable] = useState(false);
  const empty = isEmpty(chart);
  const headingId = `chart-${chart.id}`;
  return (
    <section
      aria-labelledby={headingId}
      className={cn('flex min-w-0 flex-col rounded-xl border bg-card', className)}
    >
      <div className="flex items-start justify-between gap-3 px-5 pt-4">
        <div className="min-w-0">
          <h2 id={headingId} className="text-sm font-semibold">
            {chart.title}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{chart.description}</p>
        </div>
        {/* Bars and the heatmap print every value already; only trends need a table. */}
        {isTrend(chart) && !empty && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-mr-2 -mt-1 shrink-0 text-muted-foreground"
            onClick={() => setAsTable((shown) => !shown)}
          >
            {asTable ? 'Show chart' : 'Show table'}
          </Button>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col p-5">
        {empty ? (
          <p className="flex min-h-32 flex-1 items-center justify-center text-sm text-muted-foreground">
            Nothing to show for this period.
          </p>
        ) : isTrend(chart) ? (
          asTable ? (
            <TrendTable chart={chart} bucket={bucket} currency={currency} />
          ) : (
            <Trend chart={chart} bucket={bucket} currency={currency} />
          )
        ) : chart.kind === 'bars' ? (
          <Bars chart={chart} currency={currency} />
        ) : (
          <Heatmap chart={chart} />
        )}
      </div>
    </section>
  );
}

function Trend({
  chart,
  bucket,
  currency,
}: {
  chart: TrendChart;
  bucket: ReportBucket;
  currency: string | null;
}) {
  const config: ChartConfig = Object.fromEntries(
    chart.series.map(({ key, label }, index) => [
      key,
      { label, color: SERIES_COLORS[index % SERIES_COLORS.length] },
    ]),
  );
  const data = chart.points.map(({ key, values }) => ({ key, ...values }));
  const color = (key: string) => `var(--color-${key})`;

  // Plain calls, not components: Recharts looks at its children's own types.
  const frame = [
    <CartesianGrid key="grid" vertical={false} />,
    <XAxis
      key="x"
      dataKey="key"
      tickLine={false}
      axisLine={false}
      tickMargin={8}
      minTickGap={24}
      tickFormatter={(key: string) => formatBucket(key, bucket)}
    />,
    <YAxis
      key="y"
      width={chart.format === 'money' ? 52 : 36}
      tickLine={false}
      axisLine={false}
      allowDecimals={chart.format !== 'count'}
      tickFormatter={(value: number) => formatAxis(value, chart.format, currency)}
    />,
    <ChartTooltip
      key="tooltip"
      content={
        <ChartTooltipContent
          labelFormatter={(_, payload) =>
            formatBucket(String(payload?.[0]?.payload?.key ?? ''), bucket, true)
          }
          formatter={(value, name) => (
            <span className="flex w-full items-center gap-2">
              <span
                aria-hidden
                className="size-2.5 shrink-0 rounded-[2px]"
                style={{ background: color(String(name)) }}
              />
              <span className="flex-1 text-muted-foreground">
                {config[String(name)]?.label}
              </span>
              <span className="font-medium tabular-nums">
                {formatValue(Number(value), chart.format, currency)}
              </span>
            </span>
          )}
        />
      }
    />,
    ...(chart.series.length > 1
      ? [<ChartLegend key="legend" content={<ChartLegendContent />} />]
      : []),
  ];
  const margin = { top: 8, right: 8, left: 0, bottom: 0 };

  return (
    <ChartContainer
      config={config}
      className="aspect-auto h-64 w-full"
      role="img"
      aria-label={`${chart.title}. ${chart.description} Use “Show table” for the numbers.`}
    >
      {chart.kind === 'line' ? (
        <LineChart data={data} margin={margin} accessibilityLayer={false}>
          {frame}
          {chart.series.map(({ key }) => (
            <Line
              key={key}
              dataKey={key}
              stroke={color(key)}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4, stroke: 'var(--card)', strokeWidth: 2 }}
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      ) : (
        <BarChart data={data} margin={margin} barGap={2} accessibilityLayer={false}>
          {frame}
          {chart.series.map(({ key }) => (
            <Bar
              key={key}
              dataKey={key}
              fill={color(key)}
              stackId={chart.kind === 'stacked' ? 'all' : undefined}
              // A line in the card's colour keeps stacked parts visibly apart.
              stroke={chart.kind === 'stacked' ? 'var(--card)' : undefined}
              strokeWidth={chart.kind === 'stacked' ? 1 : undefined}
              radius={chart.kind === 'stacked' ? 2 : [4, 4, 0, 0]}
              maxBarSize={24}
              isAnimationActive={false}
            />
          ))}
        </BarChart>
      )}
    </ChartContainer>
  );
}

function TrendTable({
  chart,
  bucket,
  currency,
}: {
  chart: TrendChart;
  bucket: ReportBucket;
  currency: string | null;
}) {
  return (
    <div className="max-h-64 overflow-auto">
      <Table className={ADMIN_TABLE_CLASS} aria-label={chart.title}>
        <TableHeader>
          <TableRow>
            <TableHead>Period</TableHead>
            {chart.series.map(({ key, label }) => (
              <TableHead key={key} className="text-right">
                {label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {chart.points.map(({ key, values }) => (
            <TableRow key={key}>
              <TableCell>{formatBucket(key, bucket, true)}</TableCell>
              {chart.series.map((series) => (
                <TableCell key={series.key} className="text-right tabular-nums">
                  {formatValue(values[series.key] ?? null, chart.format, currency)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** Each bar carries its own name and value, so nothing depends on hovering. */
function Bars({ chart, currency }: { chart: BarsChart; currency: string | null }) {
  const series = chart.series[0]!.key;
  const rows = chart.points.map(({ key, label, values }) => ({
    key,
    label,
    value: values[series] ?? 0,
  }));
  // A percentage is read against 100, anything else against the largest bar.
  const full =
    chart.format === 'percent' ? 100 : Math.max(...rows.map(({ value }) => value), 1);
  return (
    <ul className="flex flex-col gap-3">
      {rows.map(({ key, label, value }) => (
        <li key={key} className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
            <span className="shrink-0 font-medium tabular-nums">
              {formatValue(value, chart.format, currency)}
            </span>
          </div>
          <div aria-hidden className="h-2 rounded-r-sm bg-muted">
            <div
              className="h-full rounded-r-sm bg-data-1"
              style={{ width: `${Math.max(0, Math.min(100, (value / full) * 100))}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

const WEEKDAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

const hourLabel = (hour: number) => `${hour % 12 || 12}${hour < 12 ? 'am' : 'pm'}`;

/**
 * Laid out like a calendar: days across, hours down, which also fits a phone. The
 * counts are printed, so it reads with or without the tint.
 */
function Heatmap({ chart }: { chart: HeatmapChart }) {
  const values = new Map(
    chart.cells.map((cell) => [`${cell.day}:${cell.hour}`, cell.value]),
  );
  const busiest = Math.max(...chart.cells.map(({ value }) => value));
  const used = chart.cells.map(({ hour }) => hour);
  const first = Math.min(...used);
  const hours = Array.from(
    { length: Math.max(...used) - first + 1 },
    (_, index) => first + index,
  );
  return (
    <table
      className={cn(
        ADMIN_TABLE_CLASS,
        'w-full table-fixed border-separate border-spacing-0.5 text-xs',
      )}
      aria-label={chart.title}
    >
      <thead>
        <tr>
          <td className="w-11" />
          {WEEKDAYS.map((weekday) => (
            <th
              key={weekday}
              scope="col"
              className="pb-1 font-normal text-muted-foreground"
            >
              <abbr title={weekday} className="no-underline">
                {weekday.slice(0, 3)}
              </abbr>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {hours.map((hour) => (
          <tr key={hour}>
            <th scope="row" className="pr-2 text-right font-normal text-muted-foreground">
              {hourLabel(hour)}
            </th>
            {WEEKDAYS.map((weekday, day) => {
              const value = values.get(`${day}:${hour}`) ?? 0;
              // Tops out short of the full colour so the number stays readable on it.
              const strength = Math.round(10 + (value / busiest) * 45);
              return (
                <td
                  key={weekday}
                  className={cn(
                    'h-6 rounded-sm text-center tabular-nums',
                    !value && 'bg-muted/50',
                  )}
                  style={
                    value
                      ? {
                          background: `color-mix(in srgb, var(--data-1) ${strength}%, var(--card))`,
                        }
                      : undefined
                  }
                >
                  {value || <span className="sr-only">0</span>}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
