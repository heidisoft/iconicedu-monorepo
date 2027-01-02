import type { ReportMetricVM } from '@iconicedu/shared-types';
import type { ReportBody } from './activity-reports';
import type { FamilyLeadRow, StaffLoadRow, SupportResponseRow } from './report-data';
import { median, percent, topBars, trend } from './report-math';
import { inCurrent, inPrevious, type ReportRange } from './report-range';

/**
 * Dedicated staff (ADR-029): who looks after how much, which families have nobody, and
 * whether a lead gets families answered sooner. Workload is as it stands today; the
 * questions follow the chosen period.
 */

const DAY_HOURS = 24;

const answeredHours = (rows: SupportResponseRow[]) =>
  rows.flatMap(({ hours }) => (hours === null ? [] : [hours]));

function replyMetric(
  key: string,
  label: string,
  hint: string,
  now: SupportResponseRow[],
  before: SupportResponseRow[],
): ReportMetricVM {
  return {
    key,
    label,
    format: 'hours',
    value: median(answeredHours(now)),
    previous: median(answeredHours(before)),
    better: 'down',
    hint,
  };
}

/** Answered within a day, of all asked; an unanswered question counts against it. */
const withinDay = (rows: SupportResponseRow[]) =>
  percent(
    rows.filter(({ hours }) => hours !== null && hours <= DAY_HOURS).length,
    rows.length,
  );

export function buildStaffReport(
  range: ReportRange,
  data: {
    staff: StaffLoadRow[];
    families: FamilyLeadRow[];
    responses: SupportResponseRow[];
  },
): ReportBody {
  const { staff, families, responses } = data;
  const now = responses.filter(({ date }) => inCurrent(range, date));
  const before = responses.filter(({ date }) => inPrevious(range, date));
  const led = (rows: SupportResponseRow[], hadLead: boolean) =>
    rows.filter((row) => row.hadLead === hadLead);
  const needsLead = families
    .filter(({ hasLead }) => !hasLead)
    .sort((a, b) => b.openRequests - a.openRequests || a.added.localeCompare(b.added));
  const name = (row: StaffLoadRow) => row.name ?? 'Unnamed';

  return {
    metrics: [
      {
        key: 'families_with_lead',
        label: 'Families with a lead',
        format: 'count',
        value: families.length - needsLead.length,
        hint: 'Today, with a lead who can act',
      },
      {
        key: 'needs_lead',
        label: 'Families that need a lead',
        format: 'count',
        value: needsLead.length,
        better: 'down',
        hint: 'Today, with no lead or one who can’t act',
      },
      {
        key: 'questions',
        label: 'Questions from families',
        format: 'count',
        value: now.length,
        previous: before.length,
        hint: 'New support questions from parents and students',
      },
      {
        key: 'answered_in_day',
        label: 'Answered within a day',
        format: 'percent',
        value: withinDay(now),
        previous: withinDay(before),
        better: 'up',
        hint: 'Share of those questions with a reply in 24 hours',
      },
      replyMetric(
        'first_reply_lead',
        'First reply, with a lead',
        'Median, for families that had a lead when they asked',
        led(now, true),
        led(before, true),
      ),
      replyMetric(
        'first_reply_no_lead',
        'First reply, without a lead',
        'Median, for families that had none',
        led(now, false),
        led(before, false),
      ),
    ],
    charts: [
      {
        id: 'questions-trend',
        kind: 'stacked',
        title: 'Questions from families',
        description: 'New support questions, by whether the family had a lead then.',
        format: 'count',
        series: [
          { key: 'lead', label: 'With a lead' },
          { key: 'none', label: 'Without a lead' },
        ],
        points: trend(
          range,
          ['lead', 'none'],
          now.map(({ date, hadLead }) => ({
            date,
            series: hadLead ? 'lead' : 'none',
            amount: 1,
          })),
        ),
      },
      {
        id: 'families-per-person',
        kind: 'bars',
        title: 'Families each person leads',
        description: 'Today. The table below adds teams and classrooms.',
        format: 'count',
        series: [{ key: 'families', label: 'Families led' }],
        points: topBars(
          'families',
          staff.map((row) => ({
            key: row.profileId,
            label: name(row),
            value: row.familiesLed,
          })),
          12,
        ),
      },
    ],
    tables: [
      {
        id: 'people',
        title: 'Staff',
        description: 'What each person looks after today.',
        columns: [
          { key: 'name', label: 'Person', format: 'text' },
          { key: 'families_led', label: 'Families led', format: 'count' },
          { key: 'families_team', label: 'Families on team', format: 'count' },
          { key: 'classrooms_led', label: 'Classrooms led', format: 'count' },
          { key: 'classrooms_team', label: 'Classrooms on team', format: 'count' },
          { key: 'open', label: 'Open questions owned', format: 'count' },
          { key: 'away', label: 'Away until', format: 'date' },
        ],
        rows: [...staff]
          .sort(
            (a, b) =>
              b.familiesLed - a.familiesLed ||
              b.classroomsLed - a.classroomsLed ||
              name(a).localeCompare(name(b)),
          )
          .map((row) => [
            name(row),
            row.familiesLed,
            row.familiesTeam,
            row.classroomsLed,
            row.classroomsTeam,
            row.openRequests,
            row.awayUntil,
          ]),
      },
      {
        id: 'needs-lead',
        title: 'Families that need a lead',
        description: 'Those with open questions first. Assign a lead from Families.',
        columns: [
          { key: 'family', label: 'Family', format: 'text' },
          { key: 'parents', label: 'Parents', format: 'text' },
          { key: 'open', label: 'Open questions', format: 'count' },
          { key: 'added', label: 'Added', format: 'date' },
        ],
        rows: needsLead.map((row) => [
          row.family ?? 'Unnamed family',
          row.parents,
          row.openRequests,
          row.added,
        ]),
      },
    ],
  };
}
