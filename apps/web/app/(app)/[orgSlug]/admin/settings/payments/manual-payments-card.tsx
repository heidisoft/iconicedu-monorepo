'use client';

import * as React from 'react';
import { Landmark } from 'lucide-react';
import type { PaymentProviderVM } from '@iconicedu/shared-types';
import { Button, Input, Switch, Textarea } from '@iconicedu/ui-web';
import {
  AdminField,
  AdminFormActions,
  AdminSubmitButton,
  AdminSwitchField,
} from '@iconicedu/web/components/admin/admin-form';
import {
  ActionMessage,
  focusField,
  PaymentMethodCard,
  type ActionResult,
} from './payment-method-ui';

const MAX_INSTRUCTIONS = 2000;

export type ManualPaymentsInput = {
  enabled: boolean;
  paymentInstructions?: string;
  reason: string;
};

/** Bank transfer, cash and phone payments: on or off, and what families are told. */
export function ManualPaymentsCard({
  manual,
  busy,
  result,
  onSave,
}: {
  manual: PaymentProviderVM;
  busy: string | null;
  result: ActionResult | null;
  onSave: (input: ManualPaymentsInput) => Promise<boolean>;
}) {
  const savedEnabled = manual.status === 'active';
  const savedInstructions = manual.paymentInstructions ?? '';
  const [enabled, setEnabled] = React.useState(savedEnabled);
  const [instructions, setInstructions] = React.useState(savedInstructions);
  const [reason, setReason] = React.useState('');
  const [tried, setTried] = React.useState(false);

  const reset = React.useCallback(() => {
    setEnabled(savedEnabled);
    setInstructions(savedInstructions);
    setReason('');
    setTried(false);
  }, [savedEnabled, savedInstructions]);
  // Follow what is saved; edits stay when something else on the page reloads.
  React.useEffect(reset, [reset]);

  const dirty = enabled !== savedEnabled || instructions.trim() !== savedInstructions;
  // The API keeps the saved instructions when it is sent none, so they can't be cleared.
  const needsInstructions = (enabled || savedInstructions !== '') && !instructions.trim();
  const needsReason = !reason.trim();

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (needsInstructions) return focusField('manual-instructions');
    if (needsReason) return focusField('manual-reason');
    const saved = await onSave({
      enabled,
      paymentInstructions: instructions.trim() || undefined,
      reason: reason.trim(),
    });
    if (saved) {
      setReason('');
      setTried(false);
    }
  };

  return (
    <PaymentMethodCard
      icon={Landmark}
      accent="bg-accent-peach text-accent-peach-foreground"
      title="Bank transfer, cash and phone payments"
      description="Families pay you directly and billing staff record each payment when it arrives. Nothing is charged automatically, and lesson-credit bookings wait for staff to confirm the payment."
      provider={manual}
    >
      <form
        className="flex flex-col gap-5"
        aria-label="Manual payments"
        noValidate
        onSubmit={(event) => void submit(event)}
      >
        <AdminSwitchField
          id="manual-enabled"
          label="Accept manual payments"
          description="Families can choose this when they pay."
        >
          <Switch
            id="manual-enabled"
            checked={enabled}
            onCheckedChange={setEnabled}
            disabled={busy !== null}
          />
        </AdminSwitchField>
        <AdminField
          id="manual-instructions"
          label="What families see when paying"
          description={`${instructions.length}/${MAX_INSTRUCTIONS}. Required while manual payments are on.`}
          error={
            tried && needsInstructions
              ? enabled
                ? 'Tell families how to pay before turning this on.'
                : 'Instructions can’t be left empty once saved. Change them, or turn manual payments off.'
              : undefined
          }
        >
          <Textarea
            id="manual-instructions"
            value={instructions}
            maxLength={MAX_INSTRUCTIONS}
            rows={4}
            placeholder="Bank name, account number, and the reference families should use"
            onChange={(event) => setInstructions(event.target.value)}
            disabled={busy !== null}
          />
        </AdminField>
        {dirty ? (
          <AdminField
            id="manual-reason"
            label="Reason for this change"
            description="Kept in the billing audit log."
            required
            error={tried && needsReason ? 'Say why you’re changing this.' : undefined}
          >
            <Input
              id="manual-reason"
              value={reason}
              maxLength={500}
              onChange={(event) => setReason(event.target.value)}
              disabled={busy !== null}
            />
          </AdminField>
        ) : null}
        <ActionMessage
          result={dirty && result?.ok ? null : result}
          actions={['manual']}
        />
        <AdminFormActions divider className="justify-between">
          <p className="text-muted-foreground">
            {dirty ? 'You have unsaved changes.' : 'No unsaved changes.'}
          </p>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy !== null || !dirty}
              onClick={reset}
            >
              Discard
            </Button>
            <AdminSubmitButton
              pending={busy === 'manual'}
              pendingLabel="Saving"
              disabled={busy !== null || !dirty}
            >
              Save
            </AdminSubmitButton>
          </div>
        </AdminFormActions>
      </form>
    </PaymentMethodCard>
  );
}
