import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AcademyCurrencyVM } from '@iconicedu/shared-types';

import { AcademyCurrencyCard } from './academy-currency-card';

const api = (view: AcademyCurrencyVM, saved?: AcademyCurrencyVM) => ({
  load: vi.fn(async () => view),
  save: vi.fn(async () => saved ?? view),
});

describe('AcademyCurrencyCard (ADR-040 §9)', () => {
  it('changes the currency with a reason before anything is booked or paid', async () => {
    const user = userEvent.setup();
    const seam = api(
      { currency: 'USD', locked: false, canChange: true },
      { currency: 'GBP', locked: false, canChange: true },
    );
    render(<AcademyCurrencyCard orgId="org-1" api={seam} />);

    const select = await screen.findByRole('combobox', { name: 'Currency' });
    const button = screen.getByRole('button', { name: 'Change currency' });
    expect(button).toBeDisabled();
    await user.selectOptions(select, 'GBP');
    // A reason is needed before it can be saved.
    expect(button).toBeDisabled();
    await user.type(screen.getByLabelText('Reason for the change'), 'UK academy');
    await user.click(button);

    expect(seam.save).toHaveBeenCalledWith({ currency: 'GBP', reason: 'UK academy' });
    expect(
      await screen.findByText('The academy currency is now GBP.'),
    ).toBeInTheDocument();
  });

  it('shows the currency and why it can’t change once something is booked or paid', async () => {
    render(
      <AcademyCurrencyCard
        orgId="org-1"
        api={api({ currency: 'USD', locked: true, canChange: false })}
      />,
    );
    expect(await screen.findByLabelText('Academy currency')).toHaveTextContent('USD');
    expect(
      screen.getByText(/can’t change after the first booking or payment/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('tells staff without billing settings who can change it', async () => {
    render(
      <AcademyCurrencyCard
        orgId="org-1"
        api={api({ currency: 'USD', locked: false, canChange: false })}
      />,
    );
    expect(
      await screen.findByText('Only staff who manage billing settings can change it.'),
    ).toBeInTheDocument();
  });

  it('points to billing set-up while there is no currency yet', async () => {
    render(
      <AcademyCurrencyCard
        orgId="org-1"
        api={api({ currency: null, locked: false, canChange: false })}
      />,
    );
    expect(await screen.findByRole('link', { name: 'set up billing' })).toHaveAttribute(
      'href',
      '/admin/settings/payments/billing',
    );
  });
});
