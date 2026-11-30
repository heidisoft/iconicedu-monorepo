import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { AudienceAvatar, audienceToneColors } from './audience-avatar';
import { darkColors, lightColors } from '@/lib/theme';

describe('audienceToneColors', () => {
  it.each([
    ['everyone', 'primarySubtle', 'primary'],
    ['staff', 'periwinkle', 'periwinkleFg'],
    ['parent', 'peach', 'peachFg'],
    ['tutor', 'lime', 'limeFg'],
    ['student', 'pink', 'pinkFg'],
  ] as const)('%s uses the %s / %s theme tokens', (tone, bg, fg) => {
    for (const colors of [lightColors, darkColors]) {
      expect(audienceToneColors(tone, colors)).toEqual({
        bg: colors[bg],
        fg: colors[fg],
      });
    }
  });

  it('gives every audience its own colour', () => {
    const tones = ['everyone', 'staff', 'parent', 'tutor', 'student'] as const;
    const fills = tones.map((tone) => audienceToneColors(tone, lightColors).bg);
    expect(new Set(fills).size).toBe(tones.length);
  });
});

describe('AudienceAvatar', () => {
  it('shows initials in the tone colour with a +N badge', () => {
    render(
      <AudienceAvatar
        tone="parent"
        content={{ kind: 'initials', initials: 'AP' }}
        extraCount={2}
        colors={lightColors}
        testID="avatar"
      />,
    );
    expect(screen.getByText('AP').props.style).toEqual(
      expect.arrayContaining([expect.objectContaining({ color: lightColors.peachFg })]),
    );
    expect(screen.getByText('+2')).toBeTruthy();
    expect(screen.getByTestId('avatar').props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ backgroundColor: lightColors.peach }),
      ]),
    );
  });

  it('has no badge for a single choice', () => {
    render(
      <AudienceAvatar
        tone="everyone"
        content={{ kind: 'everyone' }}
        colors={lightColors}
      />,
    );
    expect(screen.queryByText(/^\+/)).toBeNull();
  });
});
