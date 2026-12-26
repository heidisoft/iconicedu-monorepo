import { Skeleton } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import type { ReportId } from '@iconicedu/shared-types';
import {
  AdminTableSkeleton,
  LoadingRegion,
} from '@iconicedu/web/components/admin/admin-skeletons';

import { metricGridClass } from './report-sections';

type ChartShape = 'trend' | 'bars' | 'heatmap';

/** What each report is made of, so its placeholder has the same shape. */
const SHAPES: Record<
  ReportId,
  { metrics: number; charts: ChartShape[]; tables: number[] }
> = {
  overview: { metrics: 6, charts: ['trend', 'trend'], tables: [] },
  sessions: {
    metrics: 6,
    charts: ['trend', 'heatmap', 'bars', 'bars', 'bars'],
    tables: [8],
  },
  people: {
    metrics: 6,
    charts: ['trend', 'trend', 'bars', 'bars', 'bars'],
    tables: [6],
  },
  enrollments: { metrics: 6, charts: ['trend', 'bars', 'bars', 'bars'], tables: [5] },
  tutors: { metrics: 6, charts: ['trend', 'bars', 'bars'], tables: [8] },
  learning: { metrics: 5, charts: ['trend', 'bars', 'bars', 'bars'], tables: [5, 6] },
  staff: { metrics: 6, charts: ['trend', 'bars'], tables: [7, 4] },
  finance: {
    metrics: 8,
    charts: ['trend', 'trend', 'bars', 'bars', 'bars'],
    tables: [6, 6],
  },
};

const COLUMN_HEIGHTS = [40, 65, 50, 80, 60, 90, 70, 45, 75, 55, 85, 60];

function ChartSkeleton({ shape, wide }: { shape: ChartShape; wide: boolean }) {
  return (
    <div
      className={cn(
        'flex flex-col gap-5 rounded-xl border bg-card p-5',
        wide && 'lg:col-span-2',
      )}
    >
      <div className="flex flex-col gap-1.5">
        <Skeleton className="h-4 w-40 rounded-md" />
        <Skeleton className="h-3 w-64 max-w-full rounded-md" />
      </div>
      {shape === 'trend' && (
        <div className="flex h-52 items-end gap-2 sm:gap-4">
          {COLUMN_HEIGHTS.map((height, index) => (
            <Skeleton
              key={index}
              className="flex-1 rounded-t-md rounded-b-none"
              style={{ height: `${height}%` }}
            />
          ))}
        </div>
      )}
      {shape === 'bars' &&
        [90, 65, 45, 25].map((width) => (
          <div key={width} className="flex flex-col gap-1.5">
            <div className="flex justify-between">
              <Skeleton className="h-4 w-28 rounded-md" />
              <Skeleton className="h-4 w-10 rounded-md" />
            </div>
            <Skeleton className="h-2 rounded-sm" style={{ width: `${width}%` }} />
          </div>
        ))}
      {shape === 'heatmap' && (
        <div className="grid grid-cols-8 gap-1">
          {Array.from({ length: 80 }).map((_, index) => (
            <Skeleton key={index} className="h-6 rounded-sm" />
          ))}
        </div>
      )}
    </div>
  );
}

export function ReportSkeleton({ report }: { report: ReportId }) {
  const { metrics, charts, tables } = SHAPES[report];
  return (
    <LoadingRegion label="Loading the report…" className="gap-6">
      <Skeleton className="h-4 w-96 max-w-full rounded-md" />
      <div className={metricGridClass(metrics)}>
        {Array.from({ length: metrics }).map((_, index) => (
          <div
            key={index}
            className="flex flex-col gap-2.5 rounded-xl border bg-card px-4 py-4 sm:px-5"
          >
            <Skeleton className="h-4 w-28 max-w-full rounded-md" />
            <Skeleton className="h-7 w-20 rounded-lg" />
            <Skeleton className="h-3 w-36 max-w-full rounded-md" />
          </div>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {charts.map((shape, index) => (
          <ChartSkeleton
            key={index}
            shape={shape}
            wide={index === 0 || (index === charts.length - 1 && charts.length % 2 === 0)}
          />
        ))}
      </div>
      {tables.map((columns, index) => (
        <AdminTableSkeleton key={index} columns={columns} />
      ))}
    </LoadingRegion>
  );
}
