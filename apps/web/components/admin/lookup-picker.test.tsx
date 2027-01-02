import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { LookupPicker } from './lookup-picker';

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));
// jsdom has none, and the option list scrolls to its selection.
Element.prototype.scrollIntoView ??= () => {};

const names = ['Ana', 'Ben', 'Cho', 'Dee', 'Eli', 'Fay', 'Gus', 'Hal'];
const optionsOf = (count: number) =>
  names.slice(0, count).map((label) => ({ value: `id-${label}`, label }));

async function setup(props: Partial<React.ComponentProps<typeof LookupPicker>> = {}) {
  const onChange = vi.fn();
  const user = userEvent.setup();
  render(
    <LookupPicker
      id="tutor"
      label="Tutor"
      options={optionsOf(3)}
      value=""
      onChange={onChange}
      {...props}
    />,
  );
  const trigger = screen.getByRole('combobox', { name: 'Tutor' });
  await user.click(trigger);
  return { onChange, user, trigger };
}

it('gives the id of the chosen name and closes', async () => {
  const { onChange, user, trigger } = await setup();
  expect(trigger).toHaveTextContent('Choose…');
  await user.click(screen.getByRole('option', { name: 'Ben' }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith('id-Ben');
  expect(screen.queryByRole('option')).toBeNull();
});

it('does not report choosing the same name again', async () => {
  const { onChange, user, trigger } = await setup({ value: 'id-Ben' });
  expect(trigger).toHaveTextContent('Ben');
  await user.click(screen.getByRole('option', { name: 'Ben' }));
  expect(onChange).not.toHaveBeenCalled();
});

it('offers no choice by name, and reports it as empty', async () => {
  const { onChange, user } = await setup({ value: 'id-Ben', emptyOption: 'Any tutor' });
  await user.click(screen.getByRole('option', { name: 'Any tutor' }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith('');
});

it('can be searched by name only once the list is long', async () => {
  const { user } = await setup({ options: optionsOf(8) });
  const search = screen.getByPlaceholderText('Search…');
  await user.type(search, 'CH');
  expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
    'Cho',
  ]);
  // Ids are not names.
  await user.clear(search);
  await user.type(search, 'id-');
  expect(screen.getByText('Nothing matches.')).toBeInTheDocument();
});

it('has no search box for a short list', async () => {
  await setup({ options: optionsOf(7) });
  expect(screen.getAllByRole('option')).toHaveLength(7);
  expect(screen.queryByPlaceholderText('Search…')).toBeNull();
});

it('does not open while disabled', async () => {
  const { trigger } = await setup({ disabled: true });
  expect(trigger).toBeDisabled();
  expect(screen.queryByRole('option')).toBeNull();
});
