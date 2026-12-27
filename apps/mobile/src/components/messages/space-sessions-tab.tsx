import React, { useCallback, useMemo, useState, useEffect, useRef } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView } from 'react-native';
import { CalendarDays, ChevronDown, CheckCircle2 } from 'lucide-react-native';
import { SessionHistorySkeleton } from '@/components/skeletons';
import { useTheme } from '@/providers/theme-provider';
import type { AppColors } from '@/lib/theme';
import type {
  ArchiveAwareClassScheduleVM,
  ChannelSessionCompletionVM,
  ClassScheduleVM,
} from '@iconicedu/shared-types';
import { applyArchiveCutoffToDisplaySchedules } from '@iconicedu/shared-types';
import {
  useCollapsibleHeaderScroll,
  type CollapsibleHeaderController,
} from '@/hooks/use-collapsible-header';
import {
  ClassSession,
  SessionCard,
  formatTimeBadge,
  formatOriginalTime,
  formatOriginalDate,
} from '@/components/sessions/session-card';

// ─── Types ─────────────────────────────────────────────────────────────────────

type SessionSubTab = 'upcoming' | 'past';

type MonthGroup = {
  monthKey: string;
  month: string;
  year: string;
  totalCount: number;
  completedCount: number;
  isCurrentMonth: boolean;
  sessions: ClassSession[];
};

type MonthProgressStats = {
  scheduledCount: number;
  completedCount: number;
};

export type DisplaySchedule = ArchiveAwareClassScheduleVM;

// ─── Recurring expansion helpers ───────────────────────────────────────────────

const weekdayTokens: Record<number, string> = {
  0: 'SU',
  1: 'MO',
  2: 'TU',
  3: 'WE',
  4: 'TH',
  5: 'FR',
  6: 'SA',
};

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

function occurrenceDayKey(iso: string): string {
  return iso.slice(0, 10);
}

function occurrenceIdentity(schedule: DisplaySchedule): string {
  const baseId = schedule.ids.id.includes('__')
    ? schedule.ids.id.slice(0, schedule.ids.id.indexOf('__'))
    : schedule.ids.id;

  if (schedule.uiState?.originalStartAt) {
    return `${baseId}|${schedule.uiState.originalStartAt}`;
  }

  if (schedule.ids.id.includes('__')) {
    const [, occurrenceKey = schedule.startAt] = schedule.ids.id.split('__');
    return `${baseId}|${occurrenceKey}`;
  }

  return `${baseId}|${schedule.startAt}`;
}

/**
 * `${baseScheduleId}|${epochMs}` key for one occurrence — the instant is
 * normalised through Date so a Postgres `timestamptz` and a JS `.toISOString()`
 * for the same moment collide. Mirrors the web tab's key shape.
 */
function completionKeyForSchedule(schedule: DisplaySchedule): string | null {
  const baseId = schedule.ids.id.includes('__')
    ? schedule.ids.id.slice(0, schedule.ids.id.indexOf('__'))
    : schedule.ids.id;
  const rawInstant =
    schedule.uiState?.originalStartAt ??
    (schedule.ids.id.includes('__')
      ? (schedule.ids.id.split('__')[1] ?? schedule.startAt)
      : schedule.startAt);
  const epochMs = new Date(rawInstant).getTime();
  if (!Number.isFinite(epochMs)) return null;
  return `${baseId}|${epochMs}`;
}

export function buildCompletionLookup(
  completions: ChannelSessionCompletionVM[] | undefined,
): Set<string> {
  const lookup = new Set<string>();
  (completions ?? []).forEach((completion) => {
    const epochMs = new Date(completion.occurrenceKey).getTime();
    if (!Number.isFinite(epochMs)) return;
    lookup.add(`${completion.scheduleId}|${epochMs}`);
  });
  return lookup;
}

function matchesLookup(schedule: DisplaySchedule, lookup: Set<string>): boolean {
  if (!lookup.size) return false;
  const key = completionKeyForSchedule(schedule);
  return key ? lookup.has(key) : false;
}

function isScheduleDisputed(
  schedule: DisplaySchedule,
  disputedLookup: Set<string>,
): boolean {
  return matchesLookup(schedule, disputedLookup);
}

/**
 * A session counts as complete when a party confirmed it, or when it has simply
 * elapsed without a dispute. Mirrors the web tab's isDisplayScheduleCompleted.
 */
export function isScheduleCompleted(
  schedule: DisplaySchedule,
  completionLookup: Set<string>,
  disputedLookup: Set<string>,
  nowMs: number,
): boolean {
  if (schedule.status === 'completed') return true;
  if (schedule.status === 'cancelled') return false;
  if (matchesLookup(schedule, disputedLookup)) return false;
  if (matchesLookup(schedule, completionLookup)) return true;
  return new Date(schedule.endAt).getTime() < nowMs;
}

function getCalendarWeekOfMonth(date: Date): number {
  const firstDayOfMonth = new Date(date.getFullYear(), date.getMonth(), 1);
  const firstWeekdayOffset = firstDayOfMonth.getDay();
  return Math.floor((date.getDate() + firstWeekdayOffset - 1) / 7) + 1;
}

export function expandRecurringSchedules(
  schedules: ClassScheduleVM[],
  rangeStart: Date,
  rangeEnd: Date,
): DisplaySchedule[] {
  const expanded: DisplaySchedule[] = [];
  const rangeStartDay = startOfDay(rangeStart);
  const rangeEndDay = startOfDay(rangeEnd);

  for (const event of schedules) {
    if (!event.recurrence) {
      const eventDay = startOfDay(new Date(event.startAt));
      if (eventDay >= rangeStartDay && eventDay <= rangeEndDay) {
        expanded.push({ ...event, uiState: { kind: 'default' } });
      }
      continue;
    }

    const recurrence = event.recurrence;
    const rule = recurrence.rule;
    const interval = rule.interval ?? 1;
    const baseStart = new Date(event.startAt);
    const baseDate = startOfDay(baseStart);
    const durationMs = new Date(event.endAt).getTime() - baseStart.getTime();

    const exceptions = new Set(recurrence.exceptions?.map((e) => e.occurrenceKey) ?? []);
    const exceptionsByDay = new Set(
      recurrence.exceptions?.map((e) => occurrenceDayKey(e.occurrenceKey)) ?? [],
    );
    const overrides = new Map(
      recurrence.overrides?.map((o) => [o.occurrenceKey, o.patch]) ?? [],
    );
    const overridesByDay = new Map(
      recurrence.overrides?.map((o) => [occurrenceDayKey(o.occurrenceKey), o.patch]) ??
        [],
    );

    const byWeekday = rule.byWeekday?.length
      ? rule.byWeekday
      : [weekdayTokens[baseDate.getDay()]!];

    // Add exception (skipped) occurrences
    for (const exc of recurrence.exceptions ?? []) {
      const excDayKey = occurrenceDayKey(exc.occurrenceKey);
      if (overrides.has(exc.occurrenceKey) || overridesByDay.has(excDayKey)) continue;
      const originalStart = new Date(exc.occurrenceKey);
      const originalEnd = new Date(originalStart.getTime() + durationMs);
      expanded.push({
        ...event,
        ids: { ...event.ids, id: `${event.ids.id}__${exc.occurrenceKey}__exception` },
        startAt: originalStart.toISOString(),
        endAt: originalEnd.toISOString(),
        status: 'cancelled',
        meetingLink: null,
        recurrence: undefined,
        uiState: {
          kind: 'exception',
          disabled: true,
          reason: exc.reason ?? null,
          originalStartAt: originalStart.toISOString(),
          originalEndAt: originalEnd.toISOString(),
        },
      });
    }

    const until = rule.until ? startOfDay(new Date(rule.until)) : null;
    let occurrenceCount = 0;

    for (
      let current = new Date(baseDate);
      current <= rangeEndDay;
      current = addDays(current, 1)
    ) {
      if (current < rangeStartDay) continue;
      if (until && current > until) break;

      const diffDays = (current.getTime() - baseDate.getTime()) / 86400000;
      let matches = false;
      if (rule.frequency === 'daily') {
        matches = diffDays % interval === 0;
      } else if (rule.frequency === 'weekly') {
        const weeksDiff = Math.floor(diffDays / 7);
        matches =
          weeksDiff % interval === 0 &&
          byWeekday.includes(weekdayTokens[current.getDay()]!);
      }

      const occurrenceStart = new Date(current);
      occurrenceStart.setHours(
        baseStart.getHours(),
        baseStart.getMinutes(),
        baseStart.getSeconds(),
        baseStart.getMilliseconds(),
      );
      const occurrenceKey = occurrenceStart.toISOString();
      const occDayKey = occurrenceDayKey(occurrenceKey);
      const override = overrides.get(occurrenceKey) ?? overridesByDay.get(occDayKey);
      const hasOverride = Boolean(override);

      if (!matches && !hasOverride) continue;
      if (
        (exceptions.has(occurrenceKey) || exceptionsByDay.has(occDayKey)) &&
        !hasOverride
      )
        continue;
      if (rule.count && occurrenceCount >= rule.count) break;

      const occurrenceEnd = new Date(occurrenceStart.getTime() + durationMs);
      const effectiveStart = override?.startAt
        ? new Date(override.startAt)
        : occurrenceStart;
      const effectiveEnd = override?.endAt ? new Date(override.endAt) : occurrenceEnd;

      expanded.push({
        ...event,
        ...override,
        ids: { ...event.ids, id: `${event.ids.id}__${occurrenceKey}` },
        startAt: effectiveStart.toISOString(),
        endAt: effectiveEnd.toISOString(),
        status: override?.status ?? (hasOverride ? 'rescheduled' : event.status),
        recurrence: undefined,
        uiState: override
          ? {
              kind: 'override',
              originalStartAt: occurrenceKey,
              originalEndAt: occurrenceEnd.toISOString(),
            }
          : { kind: 'default' },
      });

      occurrenceCount++;
    }
  }

  // Deduplicate: higher priority wins per base-id + day
  const deduped = new Map<string, DisplaySchedule>();
  for (const s of expanded) {
    const key = occurrenceIdentity(s);
    const existing = deduped.get(key);
    const priority = (ds: DisplaySchedule) =>
      ds.uiState?.kind === 'exception' ? 3 : ds.uiState?.kind === 'override' ? 2 : 1;
    if (!existing || priority(s) > priority(existing)) {
      deduped.set(key, s);
    }
  }

  return applyArchiveCutoffToDisplaySchedules(Array.from(deduped.values()));
}

// ─── Split + group ──────────────────────────────────────────────────────────────

function splitAndGroupSessions(
  schedules: ClassScheduleVM[],
  completionLookup: Set<string>,
  disputedLookup: Set<string>,
  nowMs: number,
): {
  upcoming: MonthGroup[];
  past: MonthGroup[];
  monthProgressStatsByKey: Map<string, MonthProgressStats>;
} {
  const now = new Date(nowMs);
  const nowDay = startOfDay(now).getTime();
  const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  const rangeStart = new Date(now.getFullYear() - 1, now.getMonth(), 1);
  const rangeEnd = new Date(now.getFullYear() + 2, now.getMonth(), 0);

  const expanded = expandRecurringSchedules(schedules, rangeStart, rangeEnd);

  const upcoming: DisplaySchedule[] = [];
  const past: DisplaySchedule[] = [];

  for (const s of expanded) {
    if (new Date(s.endAt).getTime() > nowMs) upcoming.push(s);
    else past.push(s);
  }

  upcoming.sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());
  past.sort((a, b) => new Date(b.startAt).getTime() - new Date(a.startAt).getTime());

  const monthProgressStatsByKey = new Map<string, MonthProgressStats>();
  for (const schedule of expanded) {
    const date = new Date(schedule.startAt);
    const monthKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    const current = monthProgressStatsByKey.get(monthKey) ?? {
      scheduledCount: 0,
      completedCount: 0,
    };

    if (schedule.status !== 'cancelled') {
      current.scheduledCount += 1;
    }

    if (isScheduleCompleted(schedule, completionLookup, disputedLookup, nowMs)) {
      current.completedCount += 1;
    }

    monthProgressStatsByKey.set(monthKey, current);
  }

  function groupByMonth(displaySchedules: DisplaySchedule[]): MonthGroup[] {
    const map = new Map<string, DisplaySchedule[]>();
    for (const s of displaySchedules) {
      const d = new Date(s.startAt);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(s);
    }
    return [...map.entries()].map(([key, list]) => {
      const [y, m] = key.split('-').map(Number);
      const monthDate = new Date(y!, m! - 1, 1);
      const sessionCountByWeekNumber = new Map<number, number>();
      const sessions: ClassSession[] = list.map((s) => {
        const start = new Date(s.startAt);
        const end = new Date(s.endAt);
        const startMs = start.getTime();
        const endMs = end.getTime();
        const startDay = startOfDay(start).getTime();
        const weekNumber = getCalendarWeekOfMonth(start);
        const nextSessionNumber = (sessionCountByWeekNumber.get(weekNumber) ?? 0) + 1;
        sessionCountByWeekNumber.set(weekNumber, nextSessionNumber);
        const monthLabel = start.toLocaleDateString('en-US', { month: 'short' });
        // Mirrors web isEventLive: now >= startAt && now <= endAt (cancelled sessions are never live)
        const isLive = s.status !== 'cancelled' && startMs <= nowMs && endMs >= nowMs;
        const isPast = endMs < nowMs;
        return {
          id: s.ids.id,
          lessonRef: completionKeyForSchedule(s),
          label: `${monthLabel} · Week ${weekNumber} · Session ${nextSessionNumber}`,
          time: formatTimeBadge(s.startAt),
          dayName: start.toLocaleDateString('en-US', { weekday: 'short' }),
          dayNum: String(start.getDate()),
          isToday: startDay === nowDay,
          isLive,
          isPast,
          isCompleted: isScheduleCompleted(s, completionLookup, disputedLookup, nowMs),
          isDisputed: isScheduleDisputed(s, disputedLookup),
          status: s.status,
          meetingLink: s.meetingLink ?? null,
          themeKey: s.themeKey ?? null,
          channelId:
            s.source.kind === 'class_session' ? (s.source.channelId ?? null) : null,
          variant: s.uiState?.kind ?? 'default',
          disabled: s.uiState?.disabled ?? false,
          reason: s.uiState?.reason ?? null,
          originalTime: s.uiState?.originalStartAt
            ? formatOriginalTime(s.uiState.originalStartAt)
            : null,
          originalDate: s.uiState?.originalStartAt
            ? formatOriginalDate(s.uiState.originalStartAt)
            : null,
          startAt: s.startAt,
          endAt: s.endAt,
        };
      });
      return {
        monthKey: key,
        month: monthDate.toLocaleDateString('en-US', { month: 'long' }),
        year: String(y),
        totalCount: sessions.length,
        // Strict status fallback — the tab always passes progressStats, so this
        // is only read when none are supplied. Per-occurrence confirmation state
        // lives on `session.isCompleted`.
        completedCount: sessions.filter((s) => s.status === 'completed').length,
        isCurrentMonth: key === currentMonthKey,
        sessions,
      };
    });
  }

  return {
    upcoming: groupByMonth(upcoming),
    past: groupByMonth(past),
    monthProgressStatsByKey,
  };
}

// ─── Main component ─────────────────────────────────────────────────────────────

export function SpaceSessionsTab({
  schedules,
  sessionCompletions,
  disputedSessions,
  isLoading,
  error,
  contentInsetTop,
  collapsibleHeader,
  extras,
  actionsFor,
}: {
  schedules: ClassScheduleVM[];
  sessionCompletions?: ChannelSessionCompletionVM[];
  disputedSessions?: ChannelSessionCompletionVM[];
  isLoading?: boolean;
  error?: string | null;
  /**
   * Set when a header overlays this tab (classroom hero header): the sub-tabs
   * and sessions then scroll together beneath it, starting this far down.
   */
  contentInsetTop?: number;
  /** Collapsible overlay header this tab drives while scrolling (see useCollapsibleHeaderScroll). */
  collapsibleHeader?: CollapsibleHeaderController;
  /** Above the upcoming sessions, also when there are none. */
  extras?: React.ReactNode;
  /** Under an upcoming session: what the person may change about it (ADR-041). */
  actionsFor?: (session: ClassSession) => React.ReactNode;
}) {
  const { colors } = useTheme();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const headerScroll = useCollapsibleHeaderScroll(collapsibleHeader);
  const attachHeaderScroll = headerScroll.attach;
  const scrollRef = useRef<ScrollView | null>(null);
  const setScrollRef = useCallback(
    (node: ScrollView | null) => {
      scrollRef.current = node;
      attachHeaderScroll(node);
    },
    [attachHeaderScroll],
  );
  // Tapping the collapsed header scrolls this tab back to its top.
  useEffect(() => {
    if (!collapsibleHeader) return;
    collapsibleHeader.setScrollToTop(() =>
      scrollRef.current?.scrollTo({ y: 0, animated: true }),
    );
    return () => collapsibleHeader.setScrollToTop(null);
  }, [collapsibleHeader]);
  const underHeader = contentInsetTop != null;

  const [activeSubTab, setActiveSubTab] = useState<SessionSubTab>('upcoming');
  const [expandedMonths, setExpandedMonths] = useState<Set<string>>(new Set());
  const autoSwitchedRef = useRef(false);
  const [sessionClock, setSessionClock] = useState(Date.now);

  const { upcoming, past, monthProgressStatsByKey } = useMemo(
    () =>
      splitAndGroupSessions(
        schedules,
        buildCompletionLookup(sessionCompletions),
        buildCompletionLookup(disputedSessions),
        sessionClock,
      ),
    [schedules, sessionCompletions, disputedSessions, sessionClock],
  );
  const activeJoinSession = useMemo(() => {
    for (const group of upcoming) {
      const joinable = group.sessions.find(
        (session) =>
          !session.disabled &&
          !session.isPast &&
          (!!session.meetingLink || !!session.channelId),
      );
      if (joinable) return joinable;
    }
    return null;
  }, [upcoming]);

  useEffect(() => {
    if (!activeJoinSession) return;
    const delay = Date.parse(activeJoinSession.endAt) - Date.now();
    const timer = setTimeout(
      () => setSessionClock(Date.now()),
      Math.min(2_147_483_647, Math.max(0, delay)),
    );
    return () => clearTimeout(timer);
  }, [activeJoinSession]);

  const toggleMonth = (key: string) => {
    setExpandedMonths((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // Auto-switch to 'past' if upcoming is empty but past has data (first time data loads)
  useEffect(() => {
    if (!autoSwitchedRef.current && upcoming.length === 0 && past.length > 0) {
      autoSwitchedRef.current = true;
      setActiveSubTab('past');
    }
  }, [upcoming, past]);

  // Auto-open current month (or first month) when sub-tab changes or data loads
  useEffect(() => {
    const groups = activeSubTab === 'upcoming' ? upcoming : past;
    const target = groups.find((g) => g.isCurrentMonth) ?? groups[0];
    setExpandedMonths(target ? new Set([target.monthKey]) : new Set());
  }, [activeSubTab, upcoming, past]);

  if (isLoading) {
    return (
      <View style={{ flex: 1, paddingTop: underHeader ? contentInsetTop : 0 }}>
        <SessionHistorySkeleton tabs />
      </View>
    );
  }

  if (error) {
    return (
      <View style={[s.emptyState, underHeader && { paddingTop: contentInsetTop }]}>
        <Text style={s.emptySubtitle}>{error}</Text>
      </View>
    );
  }

  const groups = activeSubTab === 'upcoming' ? upcoming.slice(0, 4) : past;

  const subTabBar = (
    <View style={s.subTabBar}>
      {(['upcoming', 'past'] as SessionSubTab[]).map((key) => (
        <TouchableOpacity
          key={key}
          style={[s.subTabBtn, activeSubTab === key && s.subTabBtnActive]}
          onPress={() => setActiveSubTab(key)}
          activeOpacity={0.7}
        >
          <Text style={[s.subTabLabel, activeSubTab === key && s.subTabLabelActive]}>
            {key === 'upcoming' ? 'Upcoming' : 'Past'}
          </Text>
        </TouchableOpacity>
      ))}
    </View>
  );

  const emptyState = (
    <View style={s.emptyState}>
      <CalendarDays size={40} color={colors.textMuted} style={{ opacity: 0.4 }} />
      <Text style={s.emptyTitle}>
        {activeSubTab === 'upcoming' ? 'No upcoming sessions' : 'No past sessions yet'}
      </Text>
      {activeSubTab === 'upcoming' && past.length > 0 && (
        <TouchableOpacity onPress={() => setActiveSubTab('past')} activeOpacity={0.7}>
          <Text style={[s.emptySubtitle, { color: colors.action }]}>
            View {past.reduce((n, g) => n + g.totalCount, 0)} past sessions →
          </Text>
        </TouchableOpacity>
      )}
      {activeSubTab === 'past' && upcoming.length > 0 && (
        <TouchableOpacity onPress={() => setActiveSubTab('upcoming')} activeOpacity={0.7}>
          <Text style={[s.emptySubtitle, { color: colors.action }]}>
            View {upcoming.reduce((n, g) => n + g.totalCount, 0)} upcoming sessions →
          </Text>
        </TouchableOpacity>
      )}
      {schedules.length === 0 && !isLoading && (
        <Text style={s.emptySubtitle}>No sessions scheduled for this space yet</Text>
      )}
    </View>
  );

  const sessionGroups = (
    <>
      {groups.map((group) => {
        const isOpen = expandedMonths.has(group.monthKey);
        const progressStats = monthProgressStatsByKey.get(group.monthKey);
        const scheduledCount = progressStats?.scheduledCount ?? group.totalCount;
        const completedCount = progressStats?.completedCount ?? group.completedCount;
        const progressPercent =
          scheduledCount > 0 ? Math.round((completedCount / scheduledCount) * 100) : 0;
        const allComplete = completedCount === scheduledCount && scheduledCount > 0;
        return (
          <View
            key={group.monthKey}
            style={[s.monthSection, group.isCurrentMonth && s.monthSectionCurrent]}
          >
            {/* Month header - collapsible */}
            <TouchableOpacity
              style={[s.monthHeader, group.isCurrentMonth && s.monthHeaderCurrent]}
              onPress={() => toggleMonth(group.monthKey)}
              activeOpacity={0.7}
            >
              <View style={{ flex: 1 }}>
                <View style={s.monthTitleRow}>
                  <Text style={s.monthTitle}>
                    {group.month} {group.year}
                  </Text>
                  {group.isCurrentMonth && (
                    <View style={s.currentMonthBadge}>
                      <Text style={s.currentMonthBadgeTxt}>Current</Text>
                    </View>
                  )}
                  {allComplete && <CheckCircle2 size={14} color={colors.success} />}
                </View>
                <Text style={s.monthMeta}>
                  {scheduledCount} {scheduledCount === 1 ? 'session' : 'sessions'}
                  {completedCount > 0 ? ` · ${completedCount} completed` : ''}
                </Text>
              </View>

              {/* Progress bar */}
              <View style={s.progressBarWrap}>
                <View style={s.progressBarTrack}>
                  <View
                    style={[
                      s.progressBarFill,
                      { width: `${Math.max(0, Math.min(100, progressPercent))}%` },
                    ]}
                  />
                </View>
                <Text style={s.progressPct}>{progressPercent}%</Text>
              </View>

              <ChevronDown
                size={18}
                color={colors.textMuted}
                style={{ transform: [{ rotate: isOpen ? '180deg' : '0deg' }] }}
              />
            </TouchableOpacity>

            {/* Session cards */}
            {isOpen &&
              group.sessions.map((session) => (
                <React.Fragment key={session.id}>
                  <SessionCard
                    session={session}
                    style={s.sessionCardItem}
                    enableCardPress={false}
                    showJoinButton={
                      activeSubTab === 'past' || session.id === activeJoinSession?.id
                    }
                  />
                  {activeSubTab === 'upcoming' ? actionsFor?.(session) : null}
                </React.Fragment>
              ))}
          </View>
        );
      })}
    </>
  );

  const above = activeSubTab === 'upcoming' ? extras : null;

  if (underHeader) {
    return (
      <ScrollView
        testID="space-sessions-scroll"
        style={s.container}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingTop: contentInsetTop,
          paddingBottom: 12,
          flexGrow: 1,
        }}
        ref={setScrollRef}
        scrollEventThrottle={16}
      >
        {subTabBar}
        {above}
        {groups.length === 0 ? (
          emptyState
        ) : (
          <View style={{ paddingTop: 12 }}>{sessionGroups}</View>
        )}
      </ScrollView>
    );
  }

  return (
    <View style={s.container}>
      {/* Sub-tabs: Upcoming | Past */}
      {subTabBar}
      {groups.length === 0 && !above ? (
        emptyState
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 12, paddingTop: above ? 0 : 12 }}
        >
          {above}
          {groups.length === 0 ? emptyState : sessionGroups}
        </ScrollView>
      )}
    </View>
  );
}

// ─── Styles ─────────────────────────────────────────────────────────────────────

function makeStyles(C: AppColors) {
  const hairline = StyleSheet.hairlineWidth;
  return StyleSheet.create({
    container: {
      flex: 1,
    },

    // Sub-tabs
    subTabBar: {
      flexDirection: 'row',
      gap: 8,
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderBottomWidth: hairline,
      borderBottomColor: C.border,
    },
    subTabBtn: {
      paddingHorizontal: 14,
      paddingVertical: 6,
      borderRadius: 20,
      backgroundColor: C.inputBg,
    },
    subTabBtnActive: {
      backgroundColor: C.ink,
    },
    subTabLabel: {
      fontSize: 14,
      fontWeight: '600',
      color: C.textMuted,
    },
    subTabLabelActive: {
      color: C.inkForeground,
    },

    // Empty state
    emptyState: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 40,
      gap: 8,
      paddingBottom: 60,
    },
    emptyTitle: {
      fontSize: 17,
      fontWeight: '600',
      color: C.text,
      textAlign: 'center',
    },
    emptySubtitle: {
      fontSize: 14,
      color: C.textMuted,
      textAlign: 'center',
      lineHeight: 20,
    },

    // Month section
    monthSection: {
      borderBottomWidth: hairline,
      borderBottomColor: C.border,
    },
    monthSectionCurrent: {
      backgroundColor: C.actionSubtle,
    },
    monthHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 12,
      gap: 8,
    },
    monthHeaderCurrent: {
      backgroundColor: C.actionSubtle,
    },
    monthTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    monthTitle: {
      fontSize: 15,
      fontWeight: '700',
      color: C.text,
    },
    monthMeta: {
      fontSize: 13,
      color: C.textMuted,
      marginTop: 1,
    },
    currentMonthBadge: {
      backgroundColor: C.primary,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
    },
    currentMonthBadgeTxt: {
      fontSize: 10,
      fontWeight: '700',
      color: C.primaryForeground,
    },

    // Progress bar
    progressBarWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    progressBarTrack: {
      width: 72,
      height: 5,
      backgroundColor: C.inputBg,
      borderRadius: 2.5,
      overflow: 'hidden',
    },
    progressBarFill: {
      height: 5,
      backgroundColor: C.primary,
      borderRadius: 2.5,
    },
    progressPct: {
      fontSize: 10,
      color: C.textMuted,
      fontWeight: '500',
      minWidth: 24,
    },

    // SessionCard spacing within the channel sessions list
    sessionCardItem: {
      marginHorizontal: 12,
      marginBottom: 8,
    },
  });
}
