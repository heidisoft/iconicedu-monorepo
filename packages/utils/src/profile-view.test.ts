import { describe, expect, it } from 'vitest';
import type { AccountRow } from '@iconicedu/shared-types';
import {
  buildAvailablePersonas,
  evaluateAddablePersonas,
  mapNotificationDefaults,
  mapNotificationScopedDefaults,
  resolveThemeKey,
} from './profile-view';

describe('profile view helpers', () => {
  it('offers the profiles a person’s roles allow and they do not have yet', () => {
    const evaluation = evaluateAddablePersonas({
      userRoles: [{ roleKey: 'guardian' }],
      primaryRole: 'owner' as AccountRow['primary_role'],
      profileRows: [{ kind: 'guardian' }, { kind: 'child' }],
    });
    expect(evaluation.addablePersonas).toEqual([{ kind: 'staff', label: 'Staff' }]);
    expect(evaluation.reasons).toEqual({
      educator: 'missing-role',
      guardian: 'already-exists',
      child: 'missing-role',
      staff: 'addable',
    });
  });

  it('lists each profile once, marking the active one', () => {
    expect(
      buildAvailablePersonas(
        [
          { id: 'p1', kind: 'guardian', display_name: 'Pat' },
          { id: 'p2', kind: 'educator', display_name: null },
          { id: 'p1', kind: 'guardian', display_name: 'Pat' },
        ],
        'p2',
      ),
    ).toEqual([
      {
        profileId: 'p1',
        kind: 'guardian',
        label: 'Parent',
        displayName: 'Pat',
        isActive: false,
      },
      {
        profileId: 'p2',
        kind: 'educator',
        label: 'Tutor',
        displayName: null,
        isActive: true,
      },
    ]);
  });

  it('maps notification preferences, or null when there are none', () => {
    expect(mapNotificationDefaults([])).toBeNull();
    expect(
      mapNotificationDefaults([
        { pref_key: 'messages', channels: ['email', ''], muted: null },
      ] as never),
    ).toEqual({ messages: { channels: ['email'], muted: null } });
    expect(
      mapNotificationScopedDefaults([
        { scopeKind: 'channel', scopeId: 'c1', prefKey: 'messages', channels: ['push'] },
        { scopeKind: 'other', scopeId: 'x', prefKey: 'messages', channels: [] },
      ]),
    ).toEqual([
      {
        scopeKind: 'channel',
        scopeId: 'c1',
        prefKey: 'messages',
        channels: ['push'],
        muted: null,
        mode: 'normal',
        mutedUntil: null,
      },
    ]);
  });

  it('keeps only known theme keys', () => {
    expect(resolveThemeKey('teal')).toBe('teal');
    expect(resolveThemeKey('plaid')).toBeNull();
  });
});
