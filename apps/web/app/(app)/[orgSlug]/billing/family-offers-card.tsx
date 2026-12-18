'use client';

import type { FamilyOffersVM } from '@iconicedu/shared-types';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@iconicedu/ui-web';

const percentOf = (basisPoints: number) => `${Number((basisPoints / 100).toFixed(2))}%`;

/** How one child stands against this month's monthly-lessons saving (ADR-024). */
export function monthlyProgressText(row: FamilyOffersVM['monthly'][number]) {
  const name = row.learnerName ?? 'Your child';
  const percent = percentOf(row.basisPoints);
  if (row.expected >= row.minCount)
    return `${name} is on track for ${row.expected} lessons this month. ${percent} of this month’s lessons comes back as credit after the month ends.`;
  const more = row.minCount - row.expected;
  return `${name} has ${row.expected} of ${row.minCount} lessons this month. ${more} more ${more === 1 ? 'lesson' : 'lessons'} this month gets ${percent} of the month back as credit.`;
}

/**
 * ADR-024: each child's progress toward the monthly-lessons saving. Shows only
 * when the academy has the offer on and the child takes part.
 */
export function MonthlyOffersCard({ offers }: { offers?: FamilyOffersVM | null }) {
  const rows = offers?.monthly ?? [];
  if (!rows.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{rows[0]!.label}</CardTitle>
        <CardDescription>
          Lessons the family cancels do not count. Moving a lesson keeps it.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {rows.map((row) => {
          const reached = row.expected >= row.minCount;
          const width = Math.min(100, Math.round((row.expected / row.minCount) * 100));
          return (
            <div key={row.learnerProfileId} className="flex flex-col gap-2">
              <p className="text-sm">{monthlyProgressText(row)}</p>
              <div
                role="progressbar"
                aria-label={`${row.learnerName ?? 'Child'}: lessons this month`}
                aria-valuemin={0}
                aria-valuemax={row.minCount}
                aria-valuenow={Math.min(row.expected, row.minCount)}
                className="h-2 overflow-hidden rounded-full bg-muted"
              >
                <div
                  className={`h-full rounded-full ${reached ? 'bg-success' : 'bg-primary'}`}
                  style={{ width: `${width}%` }}
                />
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
