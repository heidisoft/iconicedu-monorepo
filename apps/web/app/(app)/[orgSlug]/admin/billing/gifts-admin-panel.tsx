'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import type { GiftAdminVM, GiftsToPassOnVM } from '@iconicedu/shared-types';
import { Button, Input } from '@iconicedu/ui-web';
import {
  AdminField,
  AdminNativeCheckbox,
  AdminSubmitButton,
  adminFieldRowClass,
} from '@iconicedu/web/components/admin/admin-form';
import {
  ADMIN_LIST_CLASS,
  ADMIN_LIST_ITEM_CLASS,
  ADMIN_SURFACE_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import { staffGiftsApi, type StaffGiftsApi } from '@iconicedu/web/lib/gifts/gifts.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { ActionStatus, useStaffAction } from './use-staff-action';

/** Times of year families often thank a teacher; staff set this year's dates. */
const SUGGESTED_MOMENTS = [
  'Christmas',
  'Sinhala and Tamil New Year',
  'Vesak',
  'Diwali',
  'Eid',
  'Teachers’ Day',
  'End of term',
];

const toMajor = (minor: number) => (minor / 100).toString();
const toMinor = (value: FormDataEntryValue | null) =>
  Math.round(Number(String(value ?? '').trim()) * 100);

/**
 * ADR-033 for staff: whether families may send gifts, the amounts and the fee
 * they add, seasonal moments, and gifts owed to tutors, marked passed on once
 * they went out with pay.
 */
export function GiftsAdminPanel({
  orgId,
  canSettings,
  canClose,
  giftsApi: injectedApi,
}: {
  orgId: string;
  canSettings: boolean;
  canClose: boolean;
  /** Test seam; defaults to the signed-in API client. */
  giftsApi?: StaffGiftsApi;
}) {
  const api = useMemo(
    () =>
      injectedApi ?? staffGiftsApi(createApiClient(createSupabaseBrowserClient()), orgId),
    [injectedApi, orgId],
  );
  const [admin, setAdmin] = useState<GiftAdminVM>();
  const [owed, setOwed] = useState<GiftsToPassOnVM>();
  const [selected, setSelected] = useState<string[]>([]);
  const [momentTitle, setMomentTitle] = useState('');
  const { busy, error, notice, run } = useStaffAction();

  const load = useCallback(async () => {
    const result = await run(() => Promise.all([api.admin(), api.toPassOn()]), {
      fallback: 'Could not load gifts.',
      keepMessages: true,
    });
    if (!result) return;
    setAdmin(result[0]);
    setOwed(result[1]);
    setSelected([]);
  }, [api, run]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const presets = String(form.get('presets') ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)
      .map((value) => toMinor(value));
    const next = await run(
      () =>
        api.updateSettings({
          enabled: form.get('enabled') === 'on',
          presetAmountsMinor: presets,
          minAmountMinor: toMinor(form.get('min')),
          maxAmountMinor: toMinor(form.get('max')),
          feeBasisPoints: Math.round(Number(form.get('feePercent')) * 100),
          feeFixedMinor: toMinor(form.get('feeFixed')),
        }),
      { fallback: 'Could not save gift settings.', done: 'Gift settings saved.' },
    );
    if (next) setAdmin(next);
  }

  async function addMoment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = event.currentTarget;
    const form = new FormData(target);
    const next = await run(
      () =>
        api.saveMoment({
          title: momentTitle.trim(),
          prompt: String(form.get('prompt') ?? '').trim() || undefined,
          startsOn: String(form.get('startsOn')),
          endsOn: String(form.get('endsOn')),
        }),
      { fallback: 'Could not add the moment.', done: 'Moment added.' },
    );
    if (next) {
      setAdmin(next);
      setMomentTitle('');
      target.reset();
    }
  }

  async function removeMoment(momentId: string) {
    const next = await run(() => api.removeMoment(momentId), {
      fallback: 'Could not remove the moment.',
      done: 'Moment removed.',
    });
    if (next) setAdmin(next);
  }

  async function markPassedOn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = await run(
      () =>
        api.markPassedOn({
          giftIds: selected,
          note: String(form.get('note') ?? '').trim() || undefined,
        }),
      {
        fallback: 'Could not mark the gifts as passed on.',
        done: `${selected.length} gift${selected.length === 1 ? '' : 's'} marked as passed on. Tutors were told.`,
      },
    );
    if (next) {
      setOwed(next);
      setSelected([]);
    }
  }

  const settings = admin?.settings;
  const waiting = owed?.gifts.filter((gift) => !gift.passedOnAt) ?? [];

  return (
    <section className="flex flex-col gap-6" aria-labelledby="gifts-admin-heading">
      <div>
        <h2 id="gifts-admin-heading" className="text-lg font-semibold">
          Gifts to tutors
        </h2>
        <p className="text-sm text-muted-foreground">
          Families pay a gift and its processing fee on the academy&apos;s Stripe. Pass
          each gift on in full with the tutor&apos;s next pay, then mark it here. Gifts
          are not lesson income. Check how local tax rules treat gifts paid with pay
          before turning gifts on.
        </p>
      </div>
      <ActionStatus error={error} notice={notice} />

      {settings ? (
        <form
          key={JSON.stringify(settings)}
          onSubmit={saveSettings}
          className={`${ADMIN_SURFACE_CLASS} flex flex-col gap-4`}
        >
          <label className="flex items-start gap-2 text-sm">
            <AdminNativeCheckbox
              name="enabled"
              defaultChecked={settings.enabled}
              disabled={!canSettings}
            />
            Families may send gifts to their tutors
          </label>
          <div className={adminFieldRowClass}>
            <AdminField
              id="gift-presets"
              label={`Suggested amounts (${settings.currency})`}
              description="Up to six, separated by commas."
            >
              <Input
                id="gift-presets"
                name="presets"
                defaultValue={settings.presetAmountsMinor.map(toMajor).join(', ')}
                disabled={!canSettings}
              />
            </AdminField>
            <AdminField id="gift-min" label="Smallest gift">
              <Input
                id="gift-min"
                name="min"
                inputMode="decimal"
                defaultValue={toMajor(settings.minAmountMinor)}
                disabled={!canSettings}
              />
            </AdminField>
            <AdminField id="gift-max" label="Largest gift">
              <Input
                id="gift-max"
                name="max"
                inputMode="decimal"
                defaultValue={toMajor(settings.maxAmountMinor)}
                disabled={!canSettings}
              />
            </AdminField>
          </div>
          <div className={adminFieldRowClass}>
            <AdminField
              id="gift-fee-percent"
              label="Processing fee (%)"
              description="Families add this so the tutor receives the whole gift."
            >
              <Input
                id="gift-fee-percent"
                name="feePercent"
                inputMode="decimal"
                defaultValue={(settings.feeBasisPoints / 100).toString()}
                disabled={!canSettings}
              />
            </AdminField>
            <AdminField id="gift-fee-fixed" label="Plus a fixed fee">
              <Input
                id="gift-fee-fixed"
                name="feeFixed"
                inputMode="decimal"
                defaultValue={toMajor(settings.feeFixedMinor)}
                disabled={!canSettings}
              />
            </AdminField>
          </div>
          {canSettings ? (
            <AdminSubmitButton className="self-end" pending={busy}>
              Save gift settings
            </AdminSubmitButton>
          ) : null}
        </form>
      ) : null}

      {admin ? (
        <div className={`${ADMIN_SURFACE_CLASS} flex flex-col gap-4`}>
          <div>
            <h3 className="font-medium">Moments</h3>
            <p className="text-sm text-muted-foreground">
              Families can send a gift at any time. During a moment, the gift page invites
              them with your message and a matching card.
            </p>
          </div>
          {admin.moments.length ? (
            <ul className={ADMIN_LIST_CLASS}>
              {admin.moments.map((moment) => (
                <li
                  key={moment.id}
                  className={`${ADMIN_LIST_ITEM_CLASS} flex items-center justify-between gap-3`}
                >
                  <div className="min-w-0">
                    <p className="font-medium">{moment.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {moment.startsOn} to {moment.endsOn}
                      {moment.prompt ? ` · ${moment.prompt}` : ''}
                    </p>
                  </div>
                  {canSettings ? (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => void removeMoment(moment.id)}
                    >
                      Remove
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No moments yet.</p>
          )}
          {canSettings ? (
            <form onSubmit={addMoment} className="flex flex-col gap-3">
              <div className="flex flex-wrap gap-2">
                {SUGGESTED_MOMENTS.map((title) => (
                  <Button
                    key={title}
                    type="button"
                    variant={momentTitle === title ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => setMomentTitle(title)}
                  >
                    {title}
                  </Button>
                ))}
              </div>
              <div className={adminFieldRowClass}>
                <AdminField id="moment-title" label="Title" required>
                  <Input
                    id="moment-title"
                    value={momentTitle}
                    maxLength={80}
                    onChange={(event) => setMomentTitle(event.target.value)}
                    required
                  />
                </AdminField>
                <AdminField id="moment-starts" label="From" required>
                  <Input id="moment-starts" name="startsOn" type="date" required />
                </AdminField>
                <AdminField id="moment-ends" label="To" required>
                  <Input id="moment-ends" name="endsOn" type="date" required />
                </AdminField>
              </div>
              <AdminField
                id="moment-prompt"
                label="Invitation"
                description="Shown to families, e.g. “Thank your tutor this Vesak.”"
              >
                <Input id="moment-prompt" name="prompt" maxLength={280} />
              </AdminField>
              <AdminSubmitButton className="self-end" pending={busy}>
                Add moment
              </AdminSubmitButton>
            </form>
          ) : null}
        </div>
      ) : null}

      {owed ? (
        <div className={`${ADMIN_SURFACE_CLASS} flex flex-col gap-4`}>
          <h3 className="font-medium">To pass on with pay</h3>
          {owed.tutors.length ? (
            <ul className={ADMIN_LIST_CLASS}>
              {owed.tutors.map((tutor) => (
                <li
                  key={tutor.tutorProfileId}
                  className={`${ADMIN_LIST_ITEM_CLASS} flex items-center justify-between gap-3`}
                >
                  <span className="font-medium">{tutor.tutorName}</span>
                  <span className="text-sm">
                    {formatMinor(tutor.owedMinor, owed.currency)} · {tutor.giftCount} gift
                    {tutor.giftCount === 1 ? '' : 's'}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">
              Every gift has been passed on.
            </p>
          )}
          {waiting.length ? (
            <form onSubmit={markPassedOn} className="flex flex-col gap-3">
              <ul className={ADMIN_LIST_CLASS}>
                {waiting.map((gift) => (
                  <li key={gift.id} className={ADMIN_LIST_ITEM_CLASS}>
                    <label className="flex items-start gap-3 text-sm">
                      <AdminNativeCheckbox
                        checked={selected.includes(gift.id)}
                        disabled={!canClose}
                        onChange={(event) =>
                          setSelected((current) =>
                            event.target.checked
                              ? [...current, gift.id]
                              : current.filter((id) => id !== gift.id),
                          )
                        }
                        aria-label={`Gift from ${gift.fromName} to ${gift.tutorName}`}
                      />
                      <span className="flex flex-col">
                        <span>
                          {formatMinor(gift.giftMinor, gift.currency)} to {gift.tutorName}{' '}
                          from {gift.fromName}
                          {gift.giverName && gift.giverName !== gift.fromName
                            ? ` (${gift.giverName})`
                            : ''}
                        </span>
                        {gift.message ? (
                          <span className="line-clamp-2 text-muted-foreground">
                            “{gift.message}”
                          </span>
                        ) : null}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              {canClose ? (
                <div className="flex flex-wrap items-end gap-3">
                  <AdminField
                    id="gift-passed-note"
                    label="Note"
                    className="min-w-64 flex-1"
                  >
                    <Input
                      id="gift-passed-note"
                      name="note"
                      maxLength={500}
                      placeholder="e.g. Added to the January bank transfer"
                    />
                  </AdminField>
                  <AdminSubmitButton pending={busy} disabled={!selected.length}>
                    Mark passed on
                  </AdminSubmitButton>
                </div>
              ) : null}
            </form>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
