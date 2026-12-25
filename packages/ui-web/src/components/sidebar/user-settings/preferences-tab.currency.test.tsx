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
  it('is hidden for anyone but a parent', () => {
    renderTab();
    expect(screen.queryByText('Preferred currency')).toBeNull();
  });

  it('shows the saved currency and that it starts the family’s billing currency', () => {
    renderTab(vi.fn());
    fireEvent.click(screen.getByText('Currency'));

    expect(screen.getByLabelText('Preferred currency')).toHaveTextContent('AUD');
    expect(
      screen.getByText(/Your family is billed in this currency when billing starts/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/estimate/i)).toBeNull();
  });
});
