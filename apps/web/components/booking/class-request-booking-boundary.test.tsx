import React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { ClassRequestAction } from '@iconicedu/ui-web';
import { ClassRequestBookingBoundary } from './class-request-booking-boundary';

function renderBoundary(enabled: boolean) {
  render(
    <ClassRequestBookingBoundary enabled={enabled} bookPath="/acme/book">
      <ClassRequestAction
        orgSlug="acme"
        fallbackHref="/acme/s"
        canRequestClasses
        requestRole="parents"
        renderTrigger={({ canRequestClasses, fallbackHref, openDialog }) =>
          canRequestClasses ? (
            <button type="button" onClick={openDialog}>
              trigger
            </button>
          ) : (
            <a href={fallbackHref}>trigger</a>
          )
        }
      />
    </ClassRequestBookingBoundary>,
  );
}

describe('ClassRequestBookingBoundary', () => {
  it('keeps the request dialog when booking is off', () => {
    renderBoundary(false);
    expect(screen.getByRole('button', { name: 'trigger' })).toBeTruthy();
  });

  it('sends parents to booking, where requests now live, when booking is on', () => {
    renderBoundary(true);
    expect(screen.getByRole('link', { name: 'trigger' })).toHaveAttribute(
      'href',
      '/acme/book',
    );
  });
});
