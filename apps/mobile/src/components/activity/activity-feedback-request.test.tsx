// Guards the "tile closes before the low-star comment is submitted" regression:
// callers move a pending session out of Awaiting only on a `final` save.
import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import type { SessionCompletionVM } from '@iconicedu/shared-types';
import { lightColors } from '@/lib/theme';
import { toActivity } from '@/components/sessions/session-completed-tile';

const mockRate = jest.fn();
jest.mock('@/lib/api/session-completions', () => ({
  rateSessionCompletion: (...args: unknown[]) => mockRate(...args),
}));

jest.mock('lucide-react-native', () => {
  const { Text } = require('react-native');
  return new Proxy({}, { get: () => () => <Text>icon</Text> });
});

jest.mock('@/components/activity/activity-completion-check', () => ({
  ActivityCompletionCheck: () => null,
}));

import { ActivityFeedbackRequest } from './activity-feedback-request';

const completion: SessionCompletionVM = {
  id: 'c-1',
  orgId: 'org-1',
  scheduleId: 's-1',
  occurrenceKey: '2026-11-03T15:00:00.000Z',
  profileId: 'p-1',
  role: 'guardian',
  status: 'confirmed',
  rescheduleRequested: false,
  sessionEndAt: '2026-11-03T16:00:00.000Z',
  expiresAt: '2026-11-06T16:00:00.000Z',
  confirmedBy: 'self',
  rating: null,
};

function renderRequest(onRatingSubmit: jest.Mock) {
  return render(
    <ActivityFeedbackRequest
      activity={toActivity(completion)}
      colors={lightColors}
      onRatingSubmit={onRatingSubmit}
      autoDismiss={false}
      bare
    />,
  );
}

beforeEach(() => mockRate.mockReset().mockResolvedValue({ success: true }));

it('reports a 5-star tap as final', async () => {
  const onRatingSubmit = jest.fn();
  const screen = renderRequest(onRatingSubmit);

  fireEvent.press(screen.getByLabelText('Rate 5 stars'));

  await waitFor(() => expect(onRatingSubmit).toHaveBeenCalledWith({ final: true }));
});

it('keeps a low-star tap non-final until the comment is submitted', async () => {
  const onRatingSubmit = jest.fn();
  const screen = renderRequest(onRatingSubmit);

  fireEvent.press(screen.getByLabelText('Rate 3 stars'));
  await waitFor(() => expect(onRatingSubmit).toHaveBeenCalledWith({ final: false }));
  expect(onRatingSubmit).not.toHaveBeenCalledWith({ final: true });

  fireEvent.changeText(
    screen.getByPlaceholderText('Tell us what could be better...'),
    'Started late',
  );
  fireEvent.press(screen.getByLabelText('Submit feedback'));

  await waitFor(() => expect(onRatingSubmit).toHaveBeenLastCalledWith({ final: true }));
  expect(mockRate).toHaveBeenLastCalledWith(
    expect.objectContaining({ rating: 3, comment: 'Started late' }),
  );
});
