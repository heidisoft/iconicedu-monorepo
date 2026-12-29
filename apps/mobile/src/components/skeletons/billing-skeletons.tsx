import React, { useMemo } from 'react';
import { View } from 'react-native';
import { makeBillingStyles } from '@/lib/billing/billing-screen-styles';
import { makeBookingStyles } from '@/lib/billing/booking-screen-styles';
import { useTheme } from '@/providers/theme-provider';
import { PulseBox } from './pulse-box';
import { SkeletonRegion } from './skeleton-region';

/*
 * Placeholders for the screens built on `makeBillingStyles`. They use the same
 * cards, rows and chips, so they fit phones and tablets the way the screens do.
 */

const GAP = { gap: 12 };

function useBillingStyles() {
  const { colors } = useTheme();
  return useMemo(() => makeBillingStyles(colors), [colors]);
}

/** A card row: text on the left, an amount or status on the right. */
function Row({ left, right }: { left: number; right: number }) {
  const s = useBillingStyles();
  return (
    <View style={s.row}>
      <View style={{ flex: 1 }}>
        <PulseBox width={left} height={15} />
      </View>
      <PulseBox width={right} height={15} />
    </View>
  );
}

/** Billing: whether anything is owed, then lesson credit and how the family pays. */
export function BillingSkeleton() {
  const { colors } = useTheme();
  const s = useMemo(() => makeBookingStyles(colors), [colors]);
  const heading = (width: number) => (
    <View style={[s.inline, { gap: 14 }]}>
      <PulseBox width={42} height={42} radius={21} />
      <View style={{ gap: 8 }}>
        <PulseBox width={width} height={18} />
        <PulseBox width={120} height={14} />
      </View>
    </View>
  );
  return (
    <SkeletonRegion label="Loading billing" style={{ gap: 14 }}>
      <View style={s.card}>{heading(180)}</View>
      <View style={s.card}>
        {heading(110)}
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {[0, 1].map((tile) => (
            <View key={tile} style={{ flex: 1 }}>
              <PulseBox width="100%" height={78} radius={16} />
            </View>
          ))}
        </View>
        <PulseBox width="100%" height={50} radius={25} />
      </View>
      <View style={s.card}>
        <PulseBox width={110} height={18} />
        <PulseBox width="100%" height={84} radius={16} />
      </View>
    </SkeletonRegion>
  );
}

/** Booking: the first step's card, with a row for each child. */
export function BookingSkeleton() {
  const { colors } = useTheme();
  const s = useMemo(() => makeBookingStyles(colors), [colors]);
  return (
    <SkeletonRegion label="Loading booking options" style={s.card}>
      <PulseBox width={190} height={22} />
      {[0, 1, 2].map((index) => (
        <PulseBox key={index} width="100%" height={62} radius={16} />
      ))}
    </SkeletonRegion>
  );
}

/** Weekly times: the week with its arrows, seven days, then a few times. */
export function WeeklyTimesSkeleton() {
  const s = useBillingStyles();
  return (
    <SkeletonRegion label="Loading times" style={{ gap: 14 }}>
      <View style={s.row}>
        <PulseBox width={40} height={40} radius={20} />
        <PulseBox width={110} height={16} />
        <PulseBox width={40} height={40} radius={20} />
      </View>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        {[0, 1, 2, 3, 4, 5, 6].map((day) => (
          <View key={day} style={{ flex: 1 }}>
            <PulseBox width="100%" height={58} radius={14} />
          </View>
        ))}
      </View>
      <PulseBox width={96} height={18} />
      <View style={s.chips}>
        {[0, 1, 2, 3, 4].map((time) => (
          <PulseBox key={time} width={96} height={52} radius={12} />
        ))}
      </View>
    </SkeletonRegion>
  );
}

/** Where the button to the next opening appears once it is found. */
export function NextOpeningSkeleton() {
  return (
    <SkeletonRegion label="Finding the next opening">
      <PulseBox width="100%" height={50} radius={25} />
    </SkeletonRegion>
  );
}

/** Earnings: the month with its totals, then its lessons. */
export function EarningsSkeleton() {
  const s = useBookingStyles();
  return (
    <SkeletonRegion label="Loading earnings" style={{ gap: 14 }}>
      <View style={s.card}>
        <PulseBox width={150} height={22} />
        <PulseBox width="100%" height={84} radius={16} />
        {[0, 1].map((row) => (
          <View key={row} style={{ flexDirection: 'row', gap: 10 }}>
            {[0, 1].map((tile) => (
              <View key={tile} style={s.grow}>
                <PulseBox width="100%" height={66} radius={16} />
              </View>
            ))}
          </View>
        ))}
      </View>
      <View style={s.card}>
        <PulseBox width={90} height={18} />
        {[0, 1, 2].map((index) => (
          <View key={index} style={{ gap: 6 }}>
            <Row left={130} right={64} />
            <PulseBox width={200} height={13} />
          </View>
        ))}
      </View>
    </SkeletonRegion>
  );
}

/** A Teaching card's heading: its icon, title and a line under it. */
function CardHeading({ width }: { width: number }) {
  return (
    <View style={{ gap: 8 }}>
      <PulseBox width={width} height={18} />
      <PulseBox width={220} height={14} />
    </View>
  );
}

function useBookingStyles() {
  const { colors } = useTheme();
  return useMemo(() => makeBookingStyles(colors), [colors]);
}

/** Weekly availability: the days, then the hours of the open one. */
export function AvailabilitySkeleton() {
  const s = useBookingStyles();
  return (
    <SkeletonRegion label="Loading availability" style={s.card}>
      <CardHeading width={190} />
      <PulseBox width="100%" height={62} radius={16} />
      {[0, 1, 2, 3].map((row) => (
        <View key={row} style={{ flexDirection: 'row', gap: 8 }}>
          {[0, 1, 2, 3].map((hour) => (
            <View key={hour} style={{ flex: 1 }}>
              <PulseBox width="100%" height={46} radius={14} />
            </View>
          ))}
        </View>
      ))}
      <PulseBox width="100%" height={50} radius={25} />
    </SkeletonRegion>
  );
}

/** Upcoming away times: the dates, a reason, and Edit and Remove. */
export function AwayTimesSkeleton() {
  const s = useBookingStyles();
  return (
    <SkeletonRegion label="Loading away times" style={s.card}>
      <PulseBox width={110} height={18} />
      {[190, 160].map((width) => (
        <View key={width} style={{ gap: 8 }}>
          <PulseBox width={width} height={15} />
          <PulseBox width={110} height={14} />
          <View style={s.inline}>
            <PulseBox width={64} height={36} radius={18} />
            <PulseBox width={90} height={36} radius={18} />
          </View>
        </View>
      ))}
    </SkeletonRegion>
  );
}

/** Rates: one card per subject with its rate and a button to change it. */
export function RatesSkeleton() {
  const s = useBookingStyles();
  return (
    <SkeletonRegion label="Loading rates" style={{ gap: 14 }}>
      {[120, 96, 140].map((width) => (
        <View key={width} style={s.card}>
          <PulseBox width={width} height={18} />
          <Row left={90} right={110} />
          <PulseBox width={150} height={36} radius={18} />
        </View>
      ))}
    </SkeletonRegion>
  );
}

/** Cancellation terms: the two choices and Send, then what applies now. */
export function CancellationTermsSkeleton() {
  const s = useBookingStyles();
  return (
    <SkeletonRegion label="Loading cancellation terms" style={{ gap: 14 }}>
      <View style={s.card}>
        <PulseBox width={170} height={18} />
        <PulseBox width={230} height={15} />
        <PulseBox width={96} height={48} radius={14} />
        <View style={s.row}>
          <View style={s.grow}>
            <PulseBox width={200} height={15} />
          </View>
          <PulseBox width={50} height={30} radius={15} />
        </View>
        <PulseBox width="100%" height={50} radius={25} />
      </View>
      <View style={s.card}>
        <PulseBox width={110} height={18} />
        <PulseBox width={220} height={15} />
      </View>
    </SkeletonRegion>
  );
}

/** Extra lessons, new class and the invitation link: a card with a few choices. */
export function FormSkeleton({ label }: { label: string }) {
  const s = useBookingStyles();
  return (
    <SkeletonRegion label={label} style={s.card}>
      <CardHeading width={150} />
      <Pills />
      <PulseBox width="100%" height={50} radius={25} />
    </SkeletonRegion>
  );
}

/** A day's free times while they load. */
export function TimesSkeleton() {
  return (
    <SkeletonRegion label="Loading times" style={GAP}>
      <PulseBox width={130} height={16} />
      <Pills />
    </SkeletonRegion>
  );
}

function Pills() {
  const s = useBookingStyles();
  return (
    <View style={s.chips}>
      {[104, 92, 116, 92].map((width, index) => (
        <PulseBox key={index} width={width} height={44} radius={22} />
      ))}
    </View>
  );
}
