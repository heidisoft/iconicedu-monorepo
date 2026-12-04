import React from 'react';
import { render } from '@testing-library/react-native';
import { TOUR_ANCHORS } from '@/lib/tour/tour-anchors';
import { TourMessageTargetProvider, useTourMessageAnchor } from './tour-message-target';

const mockUseTourAnchor = jest.fn((_id: string | null) => ({}));
jest.mock('./use-tour-anchor', () => ({
  useTourAnchor: (id: string | null) => mockUseTourAnchor(id),
}));

function Row({ ids }: { ids: string | string[] }) {
  useTourMessageAnchor(ids);
  return null;
}

beforeEach(() => mockUseTourAnchor.mockClear());

it('registers only the row that renders the target message', () => {
  render(
    <TourMessageTargetProvider messageId="m-2">
      <Row ids="m-1" />
      <Row ids="m-2" />
      <Row ids={['m-3', 'm-2']} />
    </TourMessageTargetProvider>,
  );
  expect(mockUseTourAnchor.mock.calls.map(([id]) => id)).toEqual([
    null,
    TOUR_ANCHORS.classroomMessage,
    TOUR_ANCHORS.classroomMessage,
  ]);
});

it('registers nothing outside a provider, so other lists are never targets', () => {
  render(<Row ids="m-1" />);
  expect(mockUseTourAnchor).toHaveBeenCalledWith(null);
  expect(mockUseTourAnchor).not.toHaveBeenCalledWith(TOUR_ANCHORS.classroomMessage);
});
