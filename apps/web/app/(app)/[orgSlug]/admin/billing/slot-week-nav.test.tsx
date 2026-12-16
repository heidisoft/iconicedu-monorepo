import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { SlotWeekNav } from './slot-week-nav';

const setup = (weekStart: string, today = '2037-12-15') => {
  const onChange = vi.fn();
  render(<SlotWeekNav weekStart={weekStart} today={today} onChange={onChange} />);
  return { onChange, user: userEvent.setup() };
};
const previous = () => screen.getByRole('button', { name: 'Previous 7 days' });

it('cannot go back from today, and says these are the next 7 days', async () => {
  const { onChange, user } = setup('2037-12-15');
  expect(previous()).toBeDisabled();
  expect(screen.getByText('Next 7 days · Dec 15 – Dec 21')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Next 7 days' }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith('2037-12-22');
});

it('goes back a week, but never to before today', async () => {
  const { onChange, user } = setup('2037-12-29');
  expect(screen.getByText('Dec 29 – Jan 4')).toBeInTheDocument();
  await user.click(previous());
  expect(onChange).toHaveBeenLastCalledWith('2037-12-22');
});

it('stops at today when a whole week back would pass it', async () => {
  const { onChange, user } = setup('2037-12-18');
  await user.click(previous());
  expect(onChange).toHaveBeenCalledExactlyOnceWith('2037-12-15');
});

it('jumps to a picked date and closes, offering no day before today', async () => {
  const { onChange, user } = setup('2037-12-15');
  await user.click(screen.getByRole('button', { name: /Choose another start date/ }));
  expect(
    await screen.findByRole('button', { name: /December 14th, 2037/ }),
  ).toBeDisabled();
  await user.click(screen.getByRole('button', { name: /December 24th, 2037/ }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith('2037-12-24');
  expect(screen.queryByRole('grid')).toBeNull();
});
