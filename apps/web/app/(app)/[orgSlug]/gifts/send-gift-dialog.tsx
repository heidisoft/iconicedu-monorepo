'use client';

import * as React from 'react';
import {
  GIFT_CARD_DESIGNS,
  type GiftCardDesign,
  type GiftOptionsVM,
  type SendTutorGiftPayload,
} from '@iconicedu/shared-types';
import { Button, Input, Label, Textarea } from '@iconicedu/ui-web';
import { ResponsiveDialog } from '@iconicedu/ui-web/components/shared/responsive-dialog';
import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  CONTACT_DETAILS_MESSAGE,
  findContactDetails,
  giftProcessingFeeMinor,
} from '@iconicedu/utils';
import { GiftCard } from '@iconicedu/web/components/gifts/gift-card';
import {
  formatMinor,
  parseMajorToMinor,
} from '@iconicedu/web/lib/billing/family-billing.api';
import { GIFT_CARD_STYLES } from '@iconicedu/web/lib/gifts/gifts.api';

export type GiftDraft = Omit<SendTutorGiftPayload, 'operationKey' | 'ui' | 'returnUrl'>;

const MESSAGE_LIMIT = 1000;

/** The design a season suggests; families can pick any. */
function suggestedDesign(momentTitle: string | undefined): GiftCardDesign {
  const title = momentTitle?.toLowerCase() ?? '';
  if (/christmas|festive|holiday/.test(title)) return 'festive';
  if (/new year|avurudu|puthandu/.test(title)) return 'new_year';
  if (/vesak|diwali|deepavali|eid|lantern/.test(title)) return 'lantern';
  if (/teacher/.test(title)) return 'flowers';
  return 'thank_you';
}

/**
 * ADR-033: a family chooses a tutor, who the card is from, an amount and a
 * card, then writes a message. The processing fee is shown before paying, and
 * the tutor receives the whole gift.
 */
export function SendGiftDialog({
  open,
  onOpenChange,
  options,
  initialTutorId,
  busy,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  options: GiftOptionsVM;
  initialTutorId?: string | null;
  busy: boolean;
  onSubmit: (draft: GiftDraft) => void;
}) {
  const { settings, tutors, moment } = options;
  const currency = settings.currency;
  const [tutorId, setTutorId] = React.useState(
    initialTutorId ?? tutors[0]?.tutorProfileId,
  );
  const tutor = tutors.find((row) => row.tutorProfileId === tutorId) ?? tutors[0];
  const [from, setFrom] = React.useState<string>('');
  const [preset, setPreset] = React.useState<number | null>(
    settings.presetAmountsMinor[1] ?? settings.presetAmountsMinor[0] ?? null,
  );
  const [custom, setCustom] = React.useState('');
  const [design, setDesign] = React.useState<GiftCardDesign>(() =>
    suggestedDesign(moment?.title),
  );
  const [message, setMessage] = React.useState('');

  React.useEffect(() => {
    if (open && initialTutorId) setTutorId(initialTutorId);
  }, [open, initialTutorId]);
  // A child the newly chosen tutor doesn't teach can't sign the card.
  React.useEffect(() => {
    if (from && !tutor?.learners.some((learner) => learner.profileId === from))
      setFrom('');
  }, [from, tutor]);

  const customMinor = custom.trim() ? parseMajorToMinor(custom, currency) : null;
  const giftMinor = custom.trim() ? customMinor : preset;
  const inRange =
    giftMinor !== null &&
    giftMinor >= settings.minAmountMinor &&
    giftMinor <= settings.maxAmountMinor;
  const feeMinor = inRange ? giftProcessingFeeMinor(giftMinor, settings) : 0;
  const contactKinds = findContactDetails(message);
  const fromName =
    tutor?.learners.find((learner) => learner.profileId === from)?.displayName ??
    'Your family';
  const canSend = Boolean(tutor) && inRange && contactKinds.length === 0 && !busy;

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSend || !tutor || giftMinor === null) return;
    onSubmit({
      tutorProfileId: tutor.tutorProfileId,
      learnerProfileId: from || undefined,
      giftMinor,
      cardDesign: design,
      message: message.trim() || undefined,
    });
  }

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Send a gift"
      description="A card and a gift through the academy. Your tutor receives the whole gift with their next pay."
      dialogContentClassName="sm:max-w-3xl"
    >
      <form onSubmit={submit} className="grid gap-6 md:grid-cols-[1fr_18rem]">
        <div className="flex flex-col gap-5">
          {tutors.length > 1 ? (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">To</legend>
              <div className="flex flex-wrap gap-2">
                {tutors.map((row) => (
                  <ChoiceChip
                    key={row.tutorProfileId}
                    selected={row.tutorProfileId === tutor?.tutorProfileId}
                    onSelect={() => setTutorId(row.tutorProfileId)}
                    label={row.displayName}
                    hint={row.classroomTitles[0]}
                  />
                ))}
              </div>
            </fieldset>
          ) : null}

          {tutor && tutor.learners.length > 0 ? (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">From</legend>
              <div className="flex flex-wrap gap-2">
                <ChoiceChip
                  selected={from === ''}
                  onSelect={() => setFrom('')}
                  label="Our family"
                />
                {tutor.learners.map((learner) => (
                  <ChoiceChip
                    key={learner.profileId}
                    selected={from === learner.profileId}
                    onSelect={() => setFrom(learner.profileId)}
                    label={learner.displayName}
                  />
                ))}
              </div>
            </fieldset>
          ) : null}

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">Gift</legend>
            <div className="flex flex-wrap gap-2">
              {settings.presetAmountsMinor.map((amount) => (
                <ChoiceChip
                  key={amount}
                  selected={!custom.trim() && preset === amount}
                  onSelect={() => {
                    setPreset(amount);
                    setCustom('');
                  }}
                  label={formatMinor(amount, currency)}
                />
              ))}
            </div>
            <div className="flex items-center gap-2">
              <Label
                htmlFor="gift-custom-amount"
                className="text-sm text-muted-foreground"
              >
                Or another amount
              </Label>
              <Input
                id="gift-custom-amount"
                inputMode="decimal"
                className="w-28"
                value={custom}
                onChange={(event) => setCustom(event.target.value)}
                placeholder={(settings.minAmountMinor / 100).toFixed(0)}
              />
            </div>
            {giftMinor !== null && !inRange ? (
              <p className="text-sm text-destructive" role="alert">
                Choose between {formatMinor(settings.minAmountMinor, currency)} and{' '}
                {formatMinor(settings.maxAmountMinor, currency)}.
              </p>
            ) : null}
          </fieldset>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">Card</legend>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {GIFT_CARD_DESIGNS.map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={design === key}
                  onClick={() => setDesign(key)}
                  className={cn(
                    'rounded-xl px-2 py-3 text-xs font-medium ring-offset-2 transition',
                    GIFT_CARD_STYLES[key].className,
                    design === key
                      ? 'ring-2 ring-action'
                      : 'opacity-80 hover:opacity-100',
                  )}
                >
                  {GIFT_CARD_STYLES[key].label}
                </button>
              ))}
            </div>
          </fieldset>

          <div className="flex flex-col gap-2">
            <Label htmlFor="gift-message">Your message</Label>
            <Textarea
              id="gift-message"
              rows={4}
              maxLength={MESSAGE_LIMIT}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              placeholder={
                moment?.prompt ?? 'What has their teaching meant to your child this year?'
              }
              aria-invalid={contactKinds.length > 0}
              aria-describedby="gift-message-help"
            />
            <p
              id="gift-message-help"
              className={cn(
                'text-xs',
                contactKinds.length ? 'text-destructive' : 'text-muted-foreground',
              )}
              role={contactKinds.length ? 'alert' : undefined}
            >
              {contactKinds.length
                ? CONTACT_DETAILS_MESSAGE
                : 'Your tutor can reply with a thank-you note here. Academy staff can see cards and notes.'}
            </p>
          </div>
        </div>

        <aside className="flex flex-col gap-4">
          {tutor ? (
            <GiftCard
              design={design}
              toName={tutor.displayName}
              fromName={fromName}
              message={message.trim() || null}
              amountLabel={inRange ? formatMinor(giftMinor, currency) : null}
            />
          ) : null}
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Gift</dt>
            <dd>{inRange ? formatMinor(giftMinor, currency) : '—'}</dd>
            <dt className="text-muted-foreground">Processing fee</dt>
            <dd>{inRange ? formatMinor(feeMinor, currency) : '—'}</dd>
            <dt className="font-medium">You pay</dt>
            <dd className="font-medium">
              {inRange ? formatMinor(giftMinor + feeMinor, currency) : '—'}
            </dd>
          </dl>
          <p className="text-xs text-muted-foreground">
            The fee covers card processing, so {tutor?.displayName ?? 'your tutor'}{' '}
            receives the whole gift. A gift is a thank-you, not lesson payment, and never
            becomes lesson credit.
          </p>
          <Button type="submit" disabled={!canSend}>
            {busy
              ? 'Opening payment…'
              : inRange
                ? `Send gift · ${formatMinor(giftMinor + feeMinor, currency)}`
                : 'Send gift'}
          </Button>
        </aside>
      </form>
    </ResponsiveDialog>
  );
}

function ChoiceChip({
  selected,
  onSelect,
  label,
  hint,
}: {
  selected: boolean;
  onSelect: () => void;
  label: string;
  hint?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        'flex flex-col items-start rounded-full border px-4 py-1.5 text-sm transition',
        selected
          ? 'border-action bg-action text-action-foreground'
          : 'border-border bg-card hover:bg-muted',
        hint && 'rounded-2xl',
      )}
    >
      <span className="font-medium">{label}</span>
      {hint ? <span className="text-xs opacity-80">{hint}</span> : null}
    </button>
  );
}
