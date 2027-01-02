import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';

import { ExperimentalBillingNotice } from './experimental-billing-notice';

it.each([
  ['family', /before you pay/],
  ['tutor', /earnings here may still change/],
  ['staff', /before you send a bill or pay a tutor/],
] as const)('tells %s that billing is experimental', (audience, advice) => {
  render(<ExperimentalBillingNotice audience={audience} />);
  const note = screen.getByRole('note');
  expect(note.textContent).toMatch(/Billing is still experimental/);
  expect(note.textContent).toMatch(advice);
});
