import * as React from 'react';
import { Label } from '@iconicedu/ui-web';

export const ADMIN_SETTINGS_CARD_CLASS = 'rounded-2xl border border-border/60 bg-card';

/** A card of settings rows with a title. */
export function AdminSettingsCard({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section className={ADMIN_SETTINGS_CARD_CLASS} aria-label={title}>
      <header className="border-b border-border/60 px-5 py-4 sm:px-6">
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        <p className="text-muted-foreground mt-0.5 text-sm">{description}</p>
      </header>
      <div className="divide-y divide-border/60">{children}</div>
    </section>
  );
}

/**
 * One setting: its label and help on the left, the control on the right. Give `id`
 * for a single control it labels; a group of controls names itself instead.
 */
export function AdminSettingsRow({
  id,
  label,
  hint,
  children,
}: {
  id?: string;
  label: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-2 px-5 py-4 sm:grid-cols-3 sm:gap-6 sm:px-6">
      <div className="min-w-0">
        {id ? (
          <Label htmlFor={id} className="text-sm font-medium">
            {label}
          </Label>
        ) : (
          <p className="text-sm font-medium">{label}</p>
        )}
        {hint ? <p className="text-muted-foreground mt-1 text-xs">{hint}</p> : null}
      </div>
      <div className="min-w-0 sm:col-span-2">{children}</div>
    </div>
  );
}
