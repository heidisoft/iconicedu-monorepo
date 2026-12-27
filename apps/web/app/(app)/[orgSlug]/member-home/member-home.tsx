'use client';

import Link from 'next/link';
import {
  Banknote,
  Bell,
  CalendarClock,
  CalendarPlus,
  Plus,
  UserRound,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { FamilyContactVM, SessionCompletionVM } from '@iconicedu/shared-types';
import { Button, SessionCompletedCarousel } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';

import { HomeAutoRefresh } from '@iconicedu/web/app/(app)/[orgSlug]/home/home-auto-refresh';
import type {
  HomeDay,
  HomeSession,
} from '@iconicedu/web/app/(app)/[orgSlug]/home/home-model';
import { HomeSessions } from '@iconicedu/web/app/(app)/[orgSlug]/home/home-sessions';
import {
  HOME_CARD,
  HOME_FOCUS,
  HOME_SHORTCUT,
  HomeHeading,
  plural,
} from '@iconicedu/web/app/(app)/[orgSlug]/home/home-ui';
import type {
  MemberHomeChild,
  MemberHomeShortcut,
  MemberViewer,
} from './member-home-model';
import { NextSessionCard } from './next-session-card';
import { FamilyContactsCard } from '@iconicedu/web/components/family/family-contacts-card';
import { MyLessonActionsProvider } from '@iconicedu/web/components/lessons/my-lesson-actions-provider';

export type MemberHomeProps = {
  orgId: string;
  orgSlug: string;
  profileId?: string;
  viewer: MemberViewer;
  /** Their admin role may also manage schedules. */
  canManageSessions?: boolean;
  timezone: string | null;
  heading: { greeting: string; today: string };
  next: HomeSession | null;
  /** Sessions after the next one. */
  days: HomeDay[];
  hiddenSessionCount: number;
  openThisWeek: number;
  completion: { completed: number; pending: number } | null;
  /** The completion totals cover the whole academy (tutors with an admin role). */
  completionOrgWide: boolean;
  /** Finished sessions waiting for this person to confirm or rate. */
  toConfirm: SessionCompletionVM[];
  /** Parents only. */
  childrenList: MemberHomeChild[];
  /** The staff who look after a parent's family and classrooms. */
  contacts: FamilyContactVM[];
  activeStudents: number | null;
  shortcuts: MemberHomeShortcut[];
};

const SHORTCUT_ICONS: Record<MemberHomeShortcut['id'], LucideIcon> = {
  book: CalendarPlus,
  billing: Banknote,
  family: Users,
  teaching: CalendarClock,
  earnings: Wallet,
  notifications: Bell,
  profile: UserRound,
};

const EMPTY_TEXT: Record<MemberViewer, string> = {
  parent: 'Sessions appear here once a class is booked.',
  student: 'Your classes appear here once they are scheduled.',
  tutor: 'Sessions appear here once you have a class.',
};

function openSettings(tab: 'family' | 'account') {
  window.dispatchEvent(
    new CustomEvent('iconicedu:open-user-settings', { detail: { tab } }),
  );
}

/** Home for parents, students and tutors: the next session first, then what is left to do. */
export function MemberHome({
  orgId,
  orgSlug,
  profileId,
  viewer,
  canManageSessions = false,
  timezone,
  heading,
  next,
  days,
  hiddenSessionCount,
  openThisWeek,
  completion,
  completionOrgWide,
  toConfirm,
  childrenList,
  contacts,
  activeStudents,
  shortcuts,
}: MemberHomeProps) {
  const content = (
    <div className="mx-auto flex w-full max-w-[80rem] flex-col gap-4">
      <HomeAutoRefresh />
      <HomeHeading {...heading} />

      {next ? (
        <NextSessionCard
          key={next.item.session.id}
          orgId={orgId}
          profileId={profileId}
          session={next}
        />
      ) : null}

      <div className="grid items-start gap-4 lg:grid-cols-[13fr_7fr]">
        <div className="flex min-w-0 flex-col gap-4">
          {toConfirm.length ? (
            // The carousel removes itself after the last answer; its card goes with it.
            <div className={cn(HOME_CARD, 'pb-0 empty:hidden sm:pb-0')}>
              <SessionCompletedCarousel completions={toConfirm} timezone={timezone} />
            </div>
          ) : null}

          <section aria-labelledby="home-sessions" className={HOME_CARD}>
            <div className="flex items-center justify-between gap-3">
              <h3 id="home-sessions" className="text-base font-semibold">
                {next ? 'After that' : 'Upcoming sessions'}
              </h3>
              <Link
                href={`/${orgSlug}/class-schedule`}
                className={cn(
                  'rounded-md text-sm font-medium text-primary hover:underline',
                  HOME_FOCUS,
                )}
              >
                Open calendar
              </Link>
            </div>
            {next && !days.length ? (
              <p className="mt-3 text-sm text-muted-foreground">
                Nothing else this week or next.
              </p>
            ) : (
              <HomeSessions
                orgId={orgId}
                profileId={profileId}
                days={days}
                emptyDescription={EMPTY_TEXT[viewer]}
              />
            )}
            {hiddenSessionCount > 0 ? (
              <p className="mt-4 text-sm text-muted-foreground">
                {plural(hiddenSessionCount, 'more session')} by the end of next week.
              </p>
            ) : null}
          </section>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          {viewer === 'parent' ? (
            <ChildrenCard list={childrenList} orgSlug={orgSlug} />
          ) : null}
          {profileId ? (
            <FamilyContactsCard
              contacts={contacts}
              orgId={orgId}
              orgSlug={orgSlug}
              profileId={profileId}
              className={HOME_CARD}
            />
          ) : null}

          <section aria-labelledby="home-progress" className={HOME_CARD}>
            <h3 id="home-progress" className="text-base font-semibold">
              At a glance
            </h3>
            <dl className="mt-2 divide-y divide-border text-sm">
              <Figure label="Sessions left this week" value={openThisWeek} />
              {completion ? (
                <Figure
                  label={
                    completionOrgWide
                      ? 'Completed this month, whole academy'
                      : 'Completed this month'
                  }
                  value={completion.completed}
                />
              ) : null}
              {completion && completion.pending > 0 ? (
                <Figure label="Awaiting confirmation" value={completion.pending} />
              ) : null}
              {activeStudents !== null ? (
                <Figure label="Active students" value={activeStudents} />
              ) : null}
            </dl>
          </section>

          <section aria-labelledby="home-shortcuts" className={HOME_CARD}>
            <h3 id="home-shortcuts" className="text-base font-semibold">
              Shortcuts
            </h3>
            <ul className="mt-3 grid grid-cols-2 gap-2">
              {shortcuts.map((shortcut) => {
                const Icon = SHORTCUT_ICONS[shortcut.id];
                const body = (
                  <>
                    <Icon aria-hidden className="size-4 shrink-0 text-primary" />
                    <span className="min-w-0 break-words">{shortcut.label}</span>
                  </>
                );
                return (
                  <li key={shortcut.id} className="min-w-0">
                    {'href' in shortcut ? (
                      <Link href={shortcut.href} className={HOME_SHORTCUT}>
                        {body}
                      </Link>
                    ) : (
                      <button
                        type="button"
                        onClick={() => openSettings(shortcut.settingsTab)}
                        className={HOME_SHORTCUT}
                      >
                        {body}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
  // Parents and tutors get a link to change their own lessons in the classroom.
  if (viewer === 'student' && !canManageSessions) return content;
  return (
    <MyLessonActionsProvider
      orgId={orgId}
      orgSlug={orgSlug}
      canManageSessions={canManageSessions}
      timeZone={timezone}
    >
      {content}
    </MyLessonActionsProvider>
  );
}

function Figure({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums text-foreground">{value}</dd>
    </div>
  );
}

function ChildrenCard({ list, orgSlug }: { list: MemberHomeChild[]; orgSlug: string }) {
  return (
    <section aria-labelledby="home-children" className={HOME_CARD}>
      <h3 id="home-children" className="text-base font-semibold">
        Your children
      </h3>
      {list.length ? (
        <ul className="mt-2 divide-y divide-border">
          {list.map((child) => (
            <li key={child.id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium break-words">{child.name}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {child.next ? `Next: ${child.next}` : 'No sessions this week or next'}
                </p>
              </div>
              {child.next ? null : (
                <Button asChild size="sm" variant="outline" className="shrink-0">
                  <Link
                    href={`/${orgSlug}/book`}
                    aria-label={`Book a class for ${child.name}`}
                  >
                    Book
                  </Link>
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <div className="mt-2">
          <p className="text-sm text-muted-foreground">
            Add your child to book their first class.
          </p>
          <Button
            type="button"
            size="sm"
            className="mt-3"
            onClick={() => openSettings('family')}
          >
            <Plus aria-hidden className="mr-1.5 size-3.5" />
            Add a child
          </Button>
        </div>
      )}
    </section>
  );
}
