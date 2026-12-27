'use client';

import { useEffect, useState } from 'react';
import {
  INTRODUCTORY_GUARANTEE_COPY as COPY,
  type IntroductoryGuaranteeVM,
} from '@iconicedu/shared-types';
import { Button } from '@iconicedu/ui-web';
import {
  formatMinor,
  type familyBillingApi,
} from '@iconicedu/web/lib/billing/family-billing.api';
import { BILLING_SECTION } from './billing-ui';

/** The "not a fit" guarantee for one class; renders nothing unless it is open. */
export function IntroductoryGuarantee({
  api,
  familyId,
  enrollmentId,
  title,
  refreshBilling,
}: {
  api: ReturnType<typeof familyBillingApi>;
  familyId: string;
  enrollmentId: string;
  title: string;
  refreshBilling: () => Promise<void>;
}) {
  const [guarantee, setGuarantee] = useState<IntroductoryGuaranteeVM>();
  const [operationKey, setOperationKey] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  useEffect(() => {
    let current = true;
    api.introductoryGuarantee(familyId, enrollmentId).then(
      (result) => current && setGuarantee(result),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [api, familyId, enrollmentId]);

  if (!guarantee?.available) return null;
  const amount = (minor: number) =>
    minor > 0 ? formatMinor(minor, guarantee.currency) : null;

  async function confirm(key: string) {
    setBusy(true);
    setError('');
    try {
      const result = await api.useIntroductoryGuarantee(familyId, enrollmentId, key);
      setDone(COPY.done(amount(result.refundMinor), result.refundRequested));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not end this class.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className={`${BILLING_SECTION} space-y-2 text-sm`}
      aria-label={`${COPY.question} ${title}`}
    >
      {done ? (
        <>
          <p role="status">{done}</p>
          <Button variant="outline" onClick={() => void refreshBilling()}>
            Done
          </Button>
        </>
      ) : (
        <>
          <p className="font-medium">
            {title}: {COPY.question}
          </p>
          <p className="text-muted-foreground">
            {operationKey ? COPY.consequence(amount(guarantee.refundMinor)) : COPY.intro}
            {!operationKey && guarantee.availableUntil
              ? ` Available until ${new Date(guarantee.availableUntil).toLocaleString()}.`
              : ''}
          </p>
          {operationKey ? (
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy} onClick={() => void confirm(operationKey)}>
                {COPY.confirm}
              </Button>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => setOperationKey(undefined)}
              >
                {COPY.keep}
              </Button>
            </div>
          ) : (
            <Button
              variant="outline"
              onClick={() => setOperationKey(crypto.randomUUID())}
            >
              {COPY.action}
            </Button>
          )}
          {error ? <p role="alert">{error}</p> : null}
        </>
      )}
    </section>
  );
}
