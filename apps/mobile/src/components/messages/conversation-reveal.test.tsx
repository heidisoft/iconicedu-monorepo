import React from 'react';
import { LayoutAnimation, Text } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import {
  CONVERSATION_REVEAL_MS,
  ConversationReveal,
  animateNextLayout,
} from './conversation-reveal';

describe('ConversationReveal', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('keeps the skeleton over the list until the list is ready, then fades it away', () => {
    const view = render(
      <ConversationReveal ready={false} skeleton={<Text>skeleton</Text>}>
        <Text>messages</Text>
      </ConversationReveal>,
    );

    // The list is mounted (so it can measure and scroll) but hidden.
    expect(screen.getByText('messages')).toBeTruthy();
    expect(screen.getByTestId('conversation-reveal-content')).toHaveStyle({ opacity: 0 });
    expect(screen.getByText('skeleton')).toBeTruthy();

    view.rerender(
      <ConversationReveal ready skeleton={<Text>skeleton</Text>}>
        <Text>messages</Text>
      </ConversationReveal>,
    );
    act(() => jest.advanceTimersByTime(CONVERSATION_REVEAL_MS + 50));

    // The fade runs on the native driver; once it finishes the skeleton unmounts.
    expect(screen.queryByText('skeleton')).toBeNull();
  });

  it('shows a list that is ready on mount without any skeleton', () => {
    render(
      <ConversationReveal ready skeleton={<Text>skeleton</Text>}>
        <Text>messages</Text>
      </ConversationReveal>,
    );
    expect(screen.queryByText('skeleton')).toBeNull();
  });
});

describe('animateNextLayout', () => {
  it('eases the next layout change and never throws', () => {
    const configure = jest
      .spyOn(LayoutAnimation, 'configureNext')
      .mockImplementationOnce(() => undefined)
      .mockImplementationOnce(() => {
        throw new Error('unsupported');
      });

    animateNextLayout(240);
    expect(configure).toHaveBeenCalledWith(expect.objectContaining({ duration: 240 }));
    expect(() => animateNextLayout()).not.toThrow();
    configure.mockRestore();
  });
});
