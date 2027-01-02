'use client';

import { useCallback, useEffect, useState } from 'react';
import type { PriceTableVM } from '@iconicedu/shared-types';
import {
  PriceTable,
  priceTableSavedMessage,
} from '@iconicedu/web/components/rates/price-table';
import { ActionStatus, useStaffAction } from './billing/use-staff-action';
import type {
  PriceTableOf,
  TutorRatesAdminApi,
} from '@iconicedu/web/lib/booking/tutor-booking.api';

const today = () => new Date().toISOString().slice(0, 10);

/**
 * ADR-043 §1: loads and saves one price table: a tutor's, on their Rates tab, or a
 * subject's defaults, on the subject's page.
 */
export function PriceTableSection({
  of,
  client,
  canEdit,
  payCurrencies,
  classHref,
  onSaved,
}: {
  of: PriceTableOf;
  client: TutorRatesAdminApi;
  canEdit: boolean;
  payCurrencies?: string[];
  classHref?: (classroomId: string) => string;
  onSaved?: () => void | Promise<void>;
}) {
  const [table, setTable] = useState<PriceTableVM>();
  const [currencies, setCurrencies] = useState<{
    payCurrency?: string;
    familyCurrency?: string;
  }>({});
  const { busy, error, notice, run } = useStaffAction();
  const tutorProfileId = 'tutorProfileId' in of ? of.tutorProfileId : undefined;
  const subjectId = 'subjectId' in of ? of.subjectId : undefined;

  const load = useCallback(async () => {
    const result = await run(
      () =>
        client.priceTable(
          tutorProfileId ? { tutorProfileId } : { subjectId: subjectId! },
          { asOf: today(), ...currencies },
        ),
      { fallback: 'Could not load the prices.', keepMessages: true },
    );
    if (result) setTable(result);
  }, [client, currencies, run, subjectId, tutorProfileId]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-3">
      <ActionStatus error={error} notice={notice} />
      {table ? (
        <PriceTable
          table={table}
          payCurrencies={payCurrencies}
          canEdit={canEdit}
          busy={busy}
          classHref={classHref}
          onCurrency={(change) => setCurrencies((current) => ({ ...current, ...change }))}
          loadClasses={
            tutorProfileId
              ? () =>
                  run(() => client.priceTableClasses(tutorProfileId, today()), {
                    fallback: 'Could not load this tutor’s classes.',
                  })
              : undefined
          }
          onSave={async (input) => {
            const saved = await run(() => client.savePriceTable(of, input), {
              fallback: 'Could not save the prices.',
              done: (result) => priceTableSavedMessage(input.effectiveFrom, result),
            });
            if (!saved) return false;
            await Promise.all([load(), onSaved?.()]);
            return true;
          }}
        />
      ) : null}
    </div>
  );
}
