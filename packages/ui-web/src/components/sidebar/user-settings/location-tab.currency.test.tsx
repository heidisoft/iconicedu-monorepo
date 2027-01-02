import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { FamilyCurrencyChoicesVM, UserProfileVM } from '@iconicedu/shared-types';
import { LocationTab } from './location-tab';

const question = 'Which currency would you like to pay in?';
const location = {
  city: 'Auckland',
  region: 'Auckland',
  postalCode: '1010',
  countryCode: 'NZ',
  countryName: 'New Zealand',
} as UserProfileVM['location'];
const choices: FamilyCurrencyChoicesVM = {
  academyCurrency: 'USD',
  offered: ['USD', 'AUD'],
  regional: [],
};

function renderTab(loadCurrencyChoices?: () => Promise<FamilyCurrencyChoicesVM>) {
  const onLocationContinue = vi.fn().mockResolvedValue(undefined);
  render(
    <LocationTab
      location={location}
      expandLocation
      onLocationContinue={onLocationContinue}
      loadCurrencyChoices={loadCurrencyChoices}
    />,
  );
  return onLocationContinue;
}
const save = () =>
  fireEvent.click(screen.getByRole('button', { name: /^(Save|Continue)/ }));

describe('LocationTab currency at sign-up (ADR-043 §3)', () => {
  it('starts on the country’s currency, warns when it can’t be taken, and saves it', async () => {
    const load = async () => choices;
    const onLocationContinue = renderTab(load);
    const select = await screen.findByLabelText(question);
    expect(select).toHaveValue('NZD');
    expect(screen.getByText(/doesn’t take payments in NZD yet/)).toBeInTheDocument();
    save();
    await waitFor(() =>
      expect(onLocationContinue).toHaveBeenCalledWith(
        expect.objectContaining({ countryCode: 'NZ', currency: 'NZD' }),
      ),
    );
  });

  it('keeps the parent’s own choice', async () => {
    const load = async () => choices;
    const onLocationContinue = renderTab(load);
    fireEvent.change(await screen.findByLabelText(question), {
      target: { value: 'AUD' },
    });
    expect(screen.queryByText(/doesn’t take payments/)).toBeNull();
    save();
    await waitFor(() =>
      expect(onLocationContinue).toHaveBeenCalledWith(
        expect.objectContaining({ currency: 'AUD' }),
      ),
    );
  });

  it('asks nothing before billing is set up, or when the list can’t be read', async () => {
    const empty = vi
      .fn()
      .mockResolvedValue({ academyCurrency: null, offered: [], regional: [] });
    const onLocationContinue = renderTab(empty);
    await waitFor(() => expect(empty).toHaveBeenCalled());
    expect(screen.queryByLabelText(question)).toBeNull();
    save();
    await waitFor(() => expect(onLocationContinue).toHaveBeenCalled());
    expect(onLocationContinue.mock.lastCall![0]).not.toHaveProperty('currency');
  });
});
