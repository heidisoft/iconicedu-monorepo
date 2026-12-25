import { PROFILE_THEME_KEYS } from '@iconicedu/shared-types';
import {
  PROFILE_THEME_OPTIONS,
  SETTINGS_TABS,
  SOFT_ACCENT_PICK_BUTTON_CLASSNAME,
} from './index';

describe('user settings constants', () => {
  it('defines tabs with icon components', () => {
    expect(SETTINGS_TABS.length).toBeGreaterThan(0);
    expect(SETTINGS_TABS.every((tab) => Boolean(tab.icon))).toBe(true);
  });

  it('ends with the Activity tab, which shows only when the app gives it content', () => {
    expect(SETTINGS_TABS.at(-1)).toMatchObject({ value: 'activity', label: 'Activity' });
  });

  it('defines a shared soft accent style for helper pick buttons', () => {
    expect(SOFT_ACCENT_PICK_BUTTON_CLASSNAME).toContain('bg-primary/5');
    expect(SOFT_ACCENT_PICK_BUTTON_CLASSNAME).toContain('hover:bg-primary/10');
  });

  it('offers exactly the accent colours the API accepts', () => {
    expect(PROFILE_THEME_OPTIONS.map(({ value }) => value)).toEqual([
      ...PROFILE_THEME_KEYS,
    ]);
  });
});
