import { Flower2, Heart, Lamp, PartyPopper, Snowflake, Star } from 'lucide-react';
import type { GiftCardDesign } from '@iconicedu/shared-types';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { GIFT_CARD_STYLES } from '@iconicedu/web/lib/gifts/gifts.api';

const DESIGN_ICONS: Record<GiftCardDesign, typeof Heart> = {
  thank_you: Heart,
  festive: Snowflake,
  new_year: PartyPopper,
  lantern: Lamp,
  flowers: Flower2,
  stars: Star,
};

/**
 * The card a family sends with a gift (ADR-033), as the tutor opens it: the
 * design's greeting on the front, then the message and who it is from. The
 * amount is the tutor's to see; the fee never shows here.
 */
export function GiftCard({
  design,
  toName,
  fromName,
  message,
  amountLabel,
  className,
}: {
  design: GiftCardDesign;
  toName: string;
  fromName: string;
  message?: string | null;
  amountLabel?: string | null;
  className?: string;
}) {
  const style = GIFT_CARD_STYLES[design];
  const Icon = DESIGN_ICONS[design];
  return (
    <figure
      className={cn(
        'relative flex flex-col gap-4 overflow-hidden rounded-3xl p-6 shadow-soft',
        style.className,
        className,
      )}
      aria-label={`${style.label} card for ${toName} from ${fromName}`}
    >
      <Icon
        aria-hidden="true"
        className="absolute -right-4 -top-4 size-28 opacity-15"
        strokeWidth={1.25}
      />
      <div className="flex items-center gap-2">
        <Icon aria-hidden="true" className="size-5" />
        <p className="font-serif text-2xl leading-tight">{style.greeting}</p>
      </div>
      <p className="text-sm opacity-80">Dear {toName},</p>
      {message ? (
        <blockquote className="whitespace-pre-line text-base leading-relaxed">
          {message}
        </blockquote>
      ) : (
        <p className="text-base italic opacity-70">With thanks for everything you do.</p>
      )}
      <figcaption className="flex items-end justify-between gap-4">
        <span className="text-sm">
          With love,
          <br />
          <span className="text-base font-semibold">{fromName}</span>
        </span>
        {amountLabel ? (
          <span className="rounded-full bg-card/70 px-3 py-1 text-sm font-semibold text-foreground">
            {amountLabel}
          </span>
        ) : null}
      </figcaption>
    </figure>
  );
}
