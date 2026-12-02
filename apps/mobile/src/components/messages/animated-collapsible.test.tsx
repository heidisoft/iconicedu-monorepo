import React from 'react';
import { Text } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { AnimatedCollapsible, anchoredScrollOffset } from './animated-collapsible';

describe('AnimatedCollapsible', () => {
  it('renders nothing while closed', () => {
    render(
      <AnimatedCollapsible open={false}>
        <Text>Body</Text>
      </AnimatedCollapsible>,
    );
    expect(screen.queryByText('Body')).toBeNull();
  });

  it('mounts the content on open and removes it once closed', () => {
    const { rerender } = render(
      <AnimatedCollapsible open={false}>
        <Text>Body</Text>
      </AnimatedCollapsible>,
    );
    rerender(
      <AnimatedCollapsible open>
        <Text>Body</Text>
      </AnimatedCollapsible>,
    );
    expect(screen.getByText('Body')).toBeTruthy();

    rerender(
      <AnimatedCollapsible open={false}>
        <Text>Body</Text>
      </AnimatedCollapsible>,
    );
    expect(screen.queryByText('Body')).toBeNull();
  });
});

describe('anchoredScrollOffset', () => {
  const start = { startOffset: 100, startHeight: 0 };

  it('moves the list by as much as the section grew, holding the content above', () => {
    expect(anchoredScrollOffset({ ...start, height: 60, roomBelow: 300 })).toBe(160);
  });

  it('stops at the room below, so the rest grows upward and stays on screen', () => {
    expect(anchoredScrollOffset({ ...start, height: 500, roomBelow: 120 })).toBe(220);
  });

  it('does not move the list when there is no room below', () => {
    expect(anchoredScrollOffset({ ...start, height: 200, roomBelow: 0 })).toBe(100);
  });
});
