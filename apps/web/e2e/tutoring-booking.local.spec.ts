import { test as base, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { createServerClient } from '@supabase/ssr';
import type { MyLessonsVM, MyLessonVM } from '@iconicedu/shared-types';

// Runs against the local Supabase seed (supabase/seed.sql): ICONIC Academy, whose
// tutors teach Math, Science, English Language Arts and Study Skills. Start it with
// `pnpm --filter web test:e2e:booking`, which turns the booking flags on.
const ORG_SLUG = 'i';
const GUARDIAN_EMAIL = 'iconicedudev+guardian1@gmail.com';
const SEED_PASSWORD = 'Seed123!';
const LEARNER = 'Andrea S';
const MONTH = /^[A-Z][a-z]+ 20\d\d/;
const REASON = 'We are away that week';
const TUTOR_SUBJECTS = ['Math', 'Science', 'English Language Arts', 'Study Skills'];

function local(value: string | undefined, name: string) {
  if (!value) throw new Error(`${name} is not set; run through the booking E2E runner`);
  const url = new URL(value);
  if (!['localhost', '127.0.0.1'].includes(url.hostname))
    throw new Error('Booking E2E only runs against local services');
  return url.origin;
}

const test = base.extend<{ guardian: Page }>({
  guardian: async ({ browser, baseURL }, runScenario) => {
    const webUrl = local(baseURL, 'PLAYWRIGHT_BASE_URL');
    const authUrl = local(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      'NEXT_PUBLIC_SUPABASE_URL',
    );
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
    const signedIn = await createClient(authUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    }).auth.signInWithPassword({ email: GUARDIAN_EMAIL, password: SEED_PASSWORD });
    if (signedIn.error || !signedIn.data.session)
      throw new Error('Seed guardian sign-in failed. Is the local seed applied?');

    const context = await browser.newContext({ baseURL: webUrl });
    context.setDefaultNavigationTimeout(60_000);
    const cookies = createServerClient(authUrl, anonKey, {
      cookies: {
        getAll: () => [],
        setAll: async (values) => {
          await context.addCookies(
            values.map(({ name, value }) => ({ name, value, url: webUrl })),
          );
        },
      },
    });
    const { error } = await cookies.auth.setSession(signedIn.data.session);
    if (error) throw new Error('Unable to establish the browser session');
    const page = await context.newPage();
    await runScenario(page);
    await context.close();
  },
});

async function openBooking(page: Page, query = '') {
  await page.goto(`/${ORG_SLUG}/book${query}`);
  await expect(page.getByRole('list', { name: 'Booking steps' })).toBeVisible({
    timeout: 60_000,
  });
}

/** Steps 1–3: the student, then the subject, then the times that search opens. */
async function findWeeklyTimes(page: Page, subject: string) {
  await page.getByRole('radio', { name: LEARNER, exact: true }).click();
  const subjects = page.getByRole('group', { name: 'Subject', exact: true });
  await subjects.getByRole('button', { name: subject, exact: true }).click();
  // An empty first week opens the next week with times on its own.
  const choose = page.getByRole('button', { name: /^Choose / });
  await expect(choose.first()).toBeVisible({ timeout: 60_000 });
  return choose;
}

test.describe('tutoring booking on the local seed', () => {
  test.describe.configure({ mode: 'serial', timeout: 120_000 });
  test.skip(
    process.env.BOOKING_E2E_LOCAL !== '1',
    'Run with `pnpm --filter web test:e2e:booking` against the local seed',
  );

  test('Explore Classes opens booking, which books tutor subjects and requests the rest', async ({
    guardian: page,
  }) => {
    await page.goto(`/${ORG_SLUG}`);
    // With booking on, Explore Classes leads to booking instead of a request dialog.
    await page
      .getByRole('link', { name: /Explore (More )?Classes/ })
      .first()
      .click();
    await page.waitForURL(`**/${ORG_SLUG}/book`);
    await expect(page.getByRole('dialog', { name: 'Explore Classes' })).toHaveCount(0);

    await page.getByRole('radio', { name: LEARNER, exact: true }).click();
    const bookable = page.getByRole('group', { name: 'Subject', exact: true });
    for (const subject of TUTOR_SUBJECTS)
      await expect(
        bookable.getByRole('button', { name: subject, exact: true }),
      ).toBeVisible();
    // Subjects without a tutor are offered as requests, never as bookings.
    const requestable = page.getByRole('group', { name: 'Need another subject?' });
    await expect(
      requestable.getByRole('button', { name: 'Social Studies', exact: true }),
    ).toBeVisible();
    for (const subject of TUTOR_SUBJECTS)
      await expect(
        requestable.getByRole('button', { name: subject, exact: true }),
      ).toHaveCount(0);

    await requestable
      .getByRole('button', { name: 'Social Studies', exact: true })
      .click();
    await expect(page.getByRole('form', { name: 'Class request' })).toBeVisible();
    // Leave without sending, so the seed gets no request conversation.
    await page.getByRole('button', { name: 'Choose another subject' }).click();
    await expect(page.getByRole('group', { name: 'Subject', exact: true })).toBeVisible();
  });

  test('ignores a subject link for a subject nobody teaches', async ({
    guardian: page,
  }) => {
    await openBooking(page, '?subject=00000000-0000-0000-0000-000000000000');
    await page.getByRole('radio', { name: LEARNER, exact: true }).click();
    const subjects = page.getByRole('group', { name: 'Subject', exact: true });
    await expect(subjects).toBeVisible();
    for (const button of await subjects.getByRole('button').all())
      await expect(button).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByRole('button', { name: /^Choose / })).toHaveCount(0);
  });

  test('holds a prepaid Math time with credit options, then releases it', async ({
    guardian: page,
  }) => {
    await openBooking(page);
    const choose = await findWeeklyTimes(page, 'Math');
    await expect(choose.first()).toHaveAccessibleName(/\$45\.00/);
    await choose.first().click();

    await expect(page.getByText('Reserved for you')).toBeVisible({ timeout: 30_000 });
    const credit = page.getByRole('radiogroup', { name: 'Starting credit' });
    await expect(credit.getByRole('radio').first()).toBeVisible();
    await expect(
      page.getByRole('button', { name: /credit and book|Book using your credit/ }),
    ).toBeVisible();

    // Leaving releases the hold, so the time is free for the next run.
    await page.getByRole('button', { name: 'Change time' }).click();
    await expect(page.getByRole('button', { name: /^Choose / }).first()).toBeVisible({
      timeout: 60_000,
    });
  });

  test('books a pay-after English Language Arts class', async ({ guardian: page }) => {
    test.skip(
      process.env.BOOKING_E2E_CONFIRM !== '1',
      'Confirming writes a real booking to the seed; set BOOKING_E2E_CONFIRM=1',
    );
    await openBooking(page);
    const choose = await findWeeklyTimes(page, 'English Language Arts');
    await choose.first().click();

    await expect(page.getByText('Nothing to pay today', { exact: true })).toBeVisible({
      timeout: 30_000,
    });
    const confirm = page.getByRole('button', {
      name: 'Confirm booking · nothing to pay today',
    });
    await expect(confirm).toBeDisabled();
    await page.getByLabel(/I agree to pay monthly/).check();
    await confirm.click();
    await expect(page.getByText('Booking confirmed')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Upcoming lessons')).toBeVisible();
  });

  test('moves a booked lesson as late as it can go, then skips it (#366)', async ({
    guardian: page,
  }) => {
    test.skip(
      process.env.BOOKING_E2E_CONFIRM !== '1',
      'Moving and skipping change the seed; set BOOKING_E2E_CONFIRM=1',
    );
    // Every lesson the family may change, first to last, as the API has it now.
    const readLessons = async () => {
      const response = page.waitForResponse((r) => r.url().endsWith('/my-lessons'));
      await page.goto(`/${ORG_SLUG}`);
      const { lessons } = (await (await response).json()) as MyLessonsVM;
      return lessons.filter((row) => row.role === 'family' && row.canCancel);
    };
    // Lessons change only in their classroom's Sessions tab (ADR-041).
    const openMenu = async (lesson: MyLessonVM, all: MyLessonVM[]) => {
      await page.goto(`/${ORG_SLUG}/s/${lesson.classroomChannelId}#sessions`);
      await expect(
        page.getByRole('region', { name: 'Make-ups and extra lessons' }),
      ).toBeVisible({ timeout: 60_000 });
      const closed = page.getByRole('button', { name: MONTH, expanded: false });
      while (await closed.count()) await closed.first().click();
      const here = all.filter((r) => r.classroomChannelId === lesson.classroomChannelId);
      const index = here.findIndex((r) => r.occurrenceKey === lesson.occurrenceKey);
      await page
        .getByRole('button', { name: `More for ${lesson.classroomTitle}` })
        .nth(index)
        .click();
    };

    let lessons = await readLessons();
    const lesson = lessons.find(
      (row) => row.subject === 'English Language Arts' && row.canReschedule,
    )!;
    expect(lesson).toBeDefined();
    const current = () =>
      lessons.find(
        (row) =>
          row.scheduleId === lesson.scheduleId &&
          row.occurrenceKey === lesson.occurrenceKey,
      );

    await openMenu(lesson, lessons);
    await page.getByRole('menuitem', { name: 'Reschedule' }).click();
    const dialog = page.getByRole('dialog');
    const times = dialog
      .getByRole('group', { name: 'Replacement times' })
      .getByRole('button');
    await expect(times.first()).toBeVisible({ timeout: 30_000 });
    await times.last().click();
    await dialog.getByRole('button', { name: 'Confirm new time' }).click();
    await expect(page.getByText('Lesson rescheduled.')).toBeVisible({ timeout: 30_000 });

    // Read it back from the API: the lesson shows as moved and can still be cancelled.
    lessons = await readLessons();
    expect(current()?.moved).toBe(true);
    await openMenu(current()!, lessons);
    await page.getByRole('menuitem', { name: 'Cancel lesson' }).click();
    await expect(
      dialog.getByText('You will not be charged for this lesson.'),
    ).toBeVisible({ timeout: 30_000 });
    await dialog.getByLabel('Reason (optional)').fill(REASON);
    await dialog.getByRole('button', { name: 'Cancel lesson' }).click();
    await expect(page.getByText('Lesson cancelled.', { exact: true })).toBeVisible({
      timeout: 30_000,
    });
    // The classroom sees why, on the session itself.
    await expect(page.getByText(REASON).first()).toBeVisible({ timeout: 30_000 });

    lessons = await readLessons();
    expect(current()).toBeUndefined();
  });
});
