import { FlaskConical } from 'lucide-react';
import {
  EXPERIMENTAL_BILLING_NOTICE,
  EXPERIMENTAL_BILLING_TITLE,
  type ExperimentalBillingAudience,
} from '@iconicedu/shared-types';

/** Says billing is new, on every page that shows what someone pays or is paid. */
export function ExperimentalBillingNotice({
  audience,
}: {
  audience: ExperimentalBillingAudience;
}) {
  return (
    <div
      role="note"
      className="flex items-start gap-3 rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm"
    >
      <FlaskConical className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
      <p className="min-w-0 flex-1">
        <strong>{EXPERIMENTAL_BILLING_TITLE}.</strong>{' '}
        {EXPERIMENTAL_BILLING_NOTICE[audience]}
      </p>
    </div>
  );
}
