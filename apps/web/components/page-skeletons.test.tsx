import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import AssessmentLoading from '@iconicedu/web/app/(app)/[orgSlug]/assessments/[deliveryId]/loading';
import ResultsLoading from '@iconicedu/web/app/(app)/[orgSlug]/assessments/[deliveryId]/results/loading';
import TakeLoading from '@iconicedu/web/app/(app)/[orgSlug]/assessments/[deliveryId]/take/loading';
import AssessmentsLoading from '@iconicedu/web/app/(app)/[orgSlug]/assessments/loading';
import BillingLoading from '@iconicedu/web/app/(app)/[orgSlug]/billing/loading';
import BookLoading from '@iconicedu/web/app/(app)/[orgSlug]/book/loading';
import CalendarLoading from '@iconicedu/web/app/(app)/[orgSlug]/class-schedule/loading';
import EarningsLoading from '@iconicedu/web/app/(app)/[orgSlug]/earnings/loading';
import LiveSessionLoading from '@iconicedu/web/app/(app)/[orgSlug]/live-sessions/[sessionId]/loading';
import NotificationsLoading from '@iconicedu/web/app/(app)/[orgSlug]/notifications/loading';
import TeachingTabLoading from '@iconicedu/web/app/(app)/[orgSlug]/teaching/[tab]/loading';
import { TeachingFrame } from '@iconicedu/web/app/(app)/[orgSlug]/teaching/teaching-frame';

vi.mock('@iconicedu/ui-web', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@iconicedu/ui-web')>()),
  DashboardHeader: ({ title }: { title?: string }) => <h1>{title}</h1>,
}));

/** Teaching's layout draws the frame round its loading screen. */
const TeachingLoading = () => (
  <TeachingFrame basePath="/acme/teaching">
    <TeachingTabLoading />
  </TeachingFrame>
);

describe('page loading screens', () => {
  it.each([
    ['Billing', 'Loading billing…', BillingLoading],
    ['Book a class', 'Loading booking options…', BookLoading],
    ['Calendar', 'Loading calendar…', CalendarLoading],
    ['Notifications', 'Loading notifications…', NotificationsLoading],
    ['Earnings', 'Loading earnings…', EarningsLoading],
    ['Teaching', 'Loading availability…', TeachingLoading],
    ['Assessments', 'Loading assessments…', AssessmentsLoading],
    ['Assessment', 'Loading assessment…', AssessmentLoading],
    ['Your Results', 'Loading results…', ResultsLoading],
  ])('%s keeps its heading and announces the wait once', (title, label, Loading) => {
    render(<Loading />);

    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(label);
  });

  it.each([
    ['Loading assessment…', TakeLoading],
    ['Joining live session…', LiveSessionLoading],
  ])('announces "%s" on a full-screen page', (label, Loading) => {
    render(<Loading />);
    expect(screen.getByRole('status')).toHaveTextContent(label);
  });
});
