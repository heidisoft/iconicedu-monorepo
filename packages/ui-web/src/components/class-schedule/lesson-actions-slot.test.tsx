import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  LessonActionsProvider,
  LessonActionsSlot,
  lessonRefFor,
  lessonRefOf,
} from './lesson-actions-slot';

const key = '2027-01-10T15:00:00.000Z';
const ms = Date.parse(key);

describe('lesson refs', () => {
  it('names a weekly occurrence by its schedule and original start', () => {
    expect(lessonRefOf({ ids: { id: `schedule__${key}` }, startAt: key })).toBe(
      `schedule|${ms}`,
    );
  });

  it('keeps the original start for a moved lesson', () => {
    expect(
      lessonRefOf({
        ids: { id: `schedule__${key}` },
        startAt: '2027-01-11T15:00:00.000Z',
        uiState: { originalStartAt: '2027-01-10T15:00:00+00:00' },
      }),
    ).toBe(`schedule|${ms}`);
  });

  it('ignores the skip marker and matches the API’s occurrence key', () => {
    expect(
      lessonRefOf({ ids: { id: `schedule__${key}__exception` }, startAt: key }),
    ).toBe(lessonRefFor('schedule', '2027-01-10T15:00:00+00:00'));
  });

  it('returns null for an unreadable instant', () => {
    expect(lessonRefFor('schedule', 'not a date')).toBeNull();
  });
});

describe('LessonActionsSlot', () => {
  it('renders nothing without a provider', () => {
    const { container } = render(<LessonActionsSlot lessonRef="a|1" layout="menu" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('lets the app render actions for the lesson', () => {
    const renderActions = vi.fn(({ lessonRef, layout }) => (
      <button type="button">
        {layout}:{lessonRef}
      </button>
    ));
    render(
      <LessonActionsProvider render={renderActions}>
        <LessonActionsSlot lessonRef="a|1" layout="dialog" />
      </LessonActionsProvider>,
    );
    expect(screen.getByRole('button', { name: 'dialog:a|1' })).toBeInTheDocument();
  });
});
