/**
 * Classroom (learning-space) theme keys → solid mid-tone fill + a foreground
 * that clears contrast on it. Shared by every classroom header surface.
 */
export const THEME_KEY_COLORS: Record<string, { bg: string; fg: string }> = {
  slate: { bg: '#667487', fg: '#ffffff' },
  gray: { bg: '#6e737a', fg: '#ffffff' },
  zinc: { bg: '#73737a', fg: '#ffffff' },
  neutral: { bg: '#75726e', fg: '#ffffff' },
  stone: { bg: '#7c756b', fg: '#ffffff' },
  red: { bg: '#cc5b52', fg: '#ffffff' },
  orange: { bg: '#cf7a4e', fg: '#1f2a26' },
  amber: { bg: '#c08a3e', fg: '#1f2a26' },
  yellow: { bg: '#b09a44', fg: '#1f2a26' },
  lime: { bg: '#86a049', fg: '#1f2a26' },
  green: { bg: '#4f9d62', fg: '#ffffff' },
  emerald: { bg: '#3a9375', fg: '#ffffff' },
  teal: { bg: '#3f978f', fg: '#ffffff' },
  cyan: { bg: '#43919e', fg: '#ffffff' },
  sky: { bg: '#5090bb', fg: '#ffffff' },
  blue: { bg: '#547fb4', fg: '#ffffff' },
  indigo: { bg: '#6266a8', fg: '#ffffff' },
  violet: { bg: '#7a6aac', fg: '#ffffff' },
  purple: { bg: '#8767a6', fg: '#ffffff' },
  fuchsia: { bg: '#a5629a', fg: '#ffffff' },
  pink: { bg: '#bd6a8c', fg: '#ffffff' },
  rose: { bg: '#c56370', fg: '#ffffff' },
};

export const DEFAULT_CLASSROOM_THEME_KEY = 'emerald';

export function mixHex(hex: string, target: string, amount: number): string {
  const parse = (value: string) => {
    const n = parseInt(value.replace('#', ''), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255] as const;
  };
  const [r1, g1, b1] = parse(hex);
  const [r2, g2, b2] = parse(target);
  const mix = (a: number, b: number) => Math.round(a + (b - a) * amount);
  return `#${[mix(r1, r2), mix(g1, g2), mix(b1, b2)]
    .map((c) => c.toString(16).padStart(2, '0'))
    .join('')}`;
}

export type ClassroomHeaderTint = {
  /** Soft surface for the header — the class colour washed toward the page. */
  surface: string;
  /** The class colour itself, for the subject badge. */
  accent: string;
  /** Icon / text colour that clears contrast on `accent`. */
  accentFg: string;
  /** Translucent fill for round buttons and the avatar tray on `surface`. */
  control: string;
};

/**
 * Soft solid header colour derived from the classroom theme key: a pale tint
 * in light mode, a deep muted tone in dark mode, so the page text colours
 * stay readable on it in both.
 */
export function classroomHeaderTint(
  themeKey: string | null | undefined,
  options: { isDark: boolean; pageBg: string },
): ClassroomHeaderTint {
  const key =
    themeKey && THEME_KEY_COLORS[themeKey] ? themeKey : DEFAULT_CLASSROOM_THEME_KEY;
  const base = THEME_KEY_COLORS[key]!;
  return {
    surface: options.isDark
      ? mixHex(base.bg, options.pageBg, 0.78)
      : mixHex(base.bg, '#ffffff', 0.84),
    accent: base.bg,
    accentFg: base.fg,
    control: options.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.65)',
  };
}
