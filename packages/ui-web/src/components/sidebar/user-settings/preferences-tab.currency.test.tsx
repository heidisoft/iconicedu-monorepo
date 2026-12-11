import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { UserProfileVM } from '@iconicedu/shared-types';
import { PreferencesTab } from './preferences-tab';

const prefs = {
  timezone: 'Australia/Sydney',
  locale: 'en-AU',
  languagesSpoken: ['en'],
  preferredCurrency: 'AUD',
} as UserProfileVM['prefs'];

function renderTab(onPreferredCurrencySave?: () => void) {
  return render(
    <PreferencesTab
      currentThemeKey={'teal' as never}
      currentThemeLabel="Teal"
      profileId="profile-1"
      orgId="org-1"
      prefs={prefs}
      profileThemeOptions={[]}
      setProfileThemes={vi.fn()}
      onPrefsSave={vi.fn()}
      onPreferredCurrencySave={onPreferredCurrencySave}
    />,
  );
}

describe('PreferencesTab currency section', () => {
  it('is hidden when currency estimates are off', () => {
    renderTab();
    expect(screen.queryByText('Currency for estimates')).toBeNull();
  });

  it('shows the saved currency and explains that payments stay in the org currency', () => {
    renderTab(vi.fn());
    fireEvent.click(screen.getByText('Currency'));

    expect(screen.getByLabelText('Currency for estimates')).toHaveTextContent('AUD');
    expect(
      screen.getByText(/Prices and payments stay in your organization/),
    ).toBeInTheDocument();
  });
});
