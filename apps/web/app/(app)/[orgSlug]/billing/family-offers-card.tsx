'use client';

import { OFFER_COPY, type FamilyOffersVM } from '@iconicedu/shared-types';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@iconicedu/ui-web';
import { BILLING_CARD } from './billing-ui';

/**
 * ADR-024: each child's progress toward the monthly-lessons saving. Shows only
 * when the academy has the offer on and the child takes part.
 */
export function MonthlyOffersCard({ offers }: { offers?: FamilyOffersVM | null }) {
  const rows = offers?.monthly ?? [];
  if (!rows.length) return null;
  return (
    <Card className={BILLING_CARD}>
      <CardHeader>
        <CardTitle>{rows[0]!.label}</CardTitle>
        <CardDescription>{OFFER_COPY.monthlyNote}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {rows.map((row) => {
          const reached = row.expected >= row.minCount;
          const width = Math.min(100, Math.round((row.expected / row.minCount) * 100));
          return (
            <div key={row.learnerProfileId} className="flex flex-col gap-2">
              <p className="text-sm">{OFFER_COPY.monthlyProgress(row)}</p>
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
