import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { flowProps, search } = vi.hoisted(() => ({
  flowProps: vi.fn(),
  search: { value: '' },
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search.value),
}));
vi.mock('next/dynamic', () => ({
  default: () => (props: unknown) => {
    flowProps(props);
    return <div>Booking steps</div>;
  },
}));
vi.mock('@iconicedu/ui-web', async (original) => ({
  ...(await original<object>()),
  useSidebar: () => ({ setOpenMobile: vi.fn() }),
}));

import { BookingDialog } from './booking-dialog';

const dialog = (enabled = true) => (
  <>
    <a href="/i/book?subject=math">Book a class</a>
    <a href="/i/billing">Billing</a>
    <BookingDialog
      orgId="org-1"
      orgSlug="i"
      enabled={enabled}
      learner={{ id: 'maya', firstName: 'Maya' }}
    />
  </>
);

describe('BookingDialog', () => {
  beforeEach(() => {
    search.value = '';
    flowProps.mockClear();
    window.history.replaceState(null, '', '/i/class-schedule');
  });

  it('opens over the current page from any booking link', () => {
    render(dialog());
    expect(screen.queryByRole('dialog')).toBeNull();
    const notFollowed = !fireEvent.click(screen.getByText('Book a class'));
    expect(notFollowed).toBe(true);
    expect(window.location.pathname + window.location.search).toBe(
      '/i/class-schedule?booking=1&subject=math',
    );
  });

  it('leaves new-tab clicks and anyone who cannot book to the link', () => {
    const { rerender } = render(dialog());
    fireEvent.click(screen.getByText('Book a class'), { metaKey: true });
    rerender(dialog(false));
    fireEvent.click(screen.getByText('Book a class'));
    expect(window.location.search).toBe('');
  });

  it('follows sign-up with the first student already chosen', () => {
    search.value = 'booking=1&from=signup';
    render(dialog());
    expect(
      screen.getByRole('dialog', { name: "Next, book Maya's first class" }),
    ).toBeTruthy();
    expect(flowProps).toHaveBeenCalledWith(
      expect.objectContaining({ inDialog: true, firstLearnerId: 'maya' }),
    );
  });

  it('closes back to the page underneath', () => {
    search.value = 'booking=1';
    window.history.replaceState(null, '', '/i/class-schedule?booking=1&hold=h');
    render(dialog());
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(window.location.pathname + window.location.search).toBe('/i/class-schedule');
  });
});
