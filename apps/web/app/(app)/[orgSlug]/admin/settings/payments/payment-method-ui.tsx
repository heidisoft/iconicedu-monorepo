'use client';

import * as React from 'react';
import { CircleAlert, CircleCheck, type LucideIcon } from 'lucide-react';
import type { PaymentProviderVM } from '@iconicedu/shared-types';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  AdminField,
  AdminSubmitButton,
} from '@iconicedu/web/components/admin/admin-form';
import { ADMIN_SETTINGS_CARD_CLASS } from '@iconicedu/web/components/admin/admin-settings-card';
import { PAYMENT_STATUS_LABELS } from '@iconicedu/web/lib/billing/payment-providers.api';

/** How a save went: shown where it was made until the next one, not only as a toast. */
export type ActionResult = { action: string; ok: boolean; message: string };

/** Runs one action and says whether it worked. */
export type RunAction = (
  action: string,
  work: () => Promise<unknown>,
  success: string,
) => Promise<boolean>;

export function ActionMessage({
  result,
  actions,
}: {
  result: ActionResult | null;
  /** The actions this spot reports. */
  actions: readonly string[];
}) {
  if (!result || !actions.includes(result.action)) return null;
  const Icon = result.ok ? CircleCheck : CircleAlert;
  return (
    <p
      role={result.ok ? 'status' : 'alert'}
      className={cn(
        'flex items-start gap-2.5 rounded-xl px-4 py-3 text-sm',
        result.ok ? 'bg-success/10 text-success' : 'bg-destructive/10 text-destructive',
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{result.message}</span>
    </p>
  );
}

const STATUS_TONES: Record<PaymentProviderVM['status'], string> = {
  active: 'bg-success/10 text-success',
  pending: 'bg-warning/10 text-warning',
  restricted: 'bg-destructive/10 text-destructive',
  disconnected: 'bg-destructive/10 text-destructive',
  not_connected: 'bg-muted text-muted-foreground',
  disabled: 'bg-muted text-muted-foreground',
};

/** One way families can pay: what it is, whether it is on, and its settings. */
export function PaymentMethodCard({
  icon: Icon,
  accent,
  title,
  description,
  provider,
  children,
}: {
  icon: LucideIcon;
  /** The pastel behind the icon. */
  accent: string;
  title: string;
  description: string;
  provider: PaymentProviderVM;
  children: React.ReactNode;
}) {
  const titleId = React.useId();
  return (
    <section
      aria-labelledby={titleId}
      className={cn(ADMIN_SETTINGS_CARD_CLASS, 'overflow-hidden shadow-soft')}
    >
      <header className="flex items-start gap-4 border-b border-border/60 p-5 sm:p-6">
        <span
          aria-hidden
          className={cn(
            'flex size-11 shrink-0 items-center justify-center rounded-2xl',
            accent,
          )}
        >
          <Icon className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 id={titleId} className="text-base font-semibold tracking-tight">
              {title}
            </h2>
            <Badge variant="secondary" className={STATUS_TONES[provider.status]}>
              {provider.provider === 'manual' && provider.status === 'not_connected'
                ? 'Not set up'
                : PAYMENT_STATUS_LABELS[provider.status]}
            </Badge>
          </div>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{description}</p>
        </div>
      </header>
      <div className="flex flex-col gap-5 p-5 text-sm sm:p-6">{children}</div>
    </section>
  );
}

/** Moves to the first field a submit found a problem with. */
export function focusField(id: string) {
  document.getElementById(id)?.focus();
}

/** A button for a change that needs a reason: it asks for one, then does it. */
export function ReasonAction({
  label,
  title,
  description,
  confirmLabel,
  destructive = false,
  disabled,
  onConfirm,
}: {
  label: string;
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  disabled: boolean;
  /** Resolves false when it failed; the page says why. */
  onConfirm: (reason: string) => Promise<boolean>;
}) {
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState('');
  const [missing, setMissing] = React.useState(false);
  const [pending, setPending] = React.useState(false);

  const change = (next: boolean) => {
    if (pending) return;
    setOpen(next);
    setReason('');
    setMissing(false);
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!reason.trim()) {
      setMissing(true);
      focusField(id);
      return;
    }
    setPending(true);
    await onConfirm(reason.trim());
    setPending(false);
    setOpen(false);
    setReason('');
  };

  return (
    <>
      <Button
        type="button"
        variant={destructive ? 'destructive' : 'default'}
        disabled={disabled}
        onClick={() => change(true)}
      >
        {label}
      </Button>
      <Dialog open={open} onOpenChange={change}>
        <DialogContent>
          <form className="flex flex-col gap-5" noValidate onSubmit={submit}>
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription>{description}</DialogDescription>
            </DialogHeader>
            <AdminField
              id={id}
              label="Reason"
              description="Kept in the billing audit log."
              required
              error={
                missing && !reason.trim() ? 'Say why you’re changing this.' : undefined
              }
            >
              <Input
                id={id}
                value={reason}
                maxLength={500}
                disabled={pending}
                onChange={(event) => setReason(event.target.value)}
              />
            </AdminField>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => change(false)}
              >
                Cancel
              </Button>
              <AdminSubmitButton
                variant={destructive ? 'destructive' : 'default'}
                pending={pending}
              >
                {confirmLabel}
              </AdminSubmitButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
