import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { getChannelTopicIcon } from '@/lib/learning-space-icons';

/**
 * Decorative banner pattern for the classroom hero header: the class's own
 * topic icon scattered with soft rings and dots, in the class colour at low
 * opacity. Placement is seeded by the class, so each class keeps the same
 * banner every time, and it leans to the right so the title stays readable.
 * Pure decoration — hidden from assistive tech and never takes touches.
 */

export type PatternMotif = {
  kind: 'icon' | 'ring' | 'dot';
  /** Centre, as a fraction of the banner's width / height. */
  x: number;
  y: number;
  size: number;
  rotate: number;
  opacity: number;
};

/** FNV-1a: a stable 32-bit hash of the seed string. */
function hashSeed(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32: small deterministic PRNG, plenty for decoration. */
function seededRandom(seed: string) {
  let a = hashSeed(seed);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const COLS = 4;
const ROWS = 3;
/** Motifs stay right of this fraction of the width, clear of the title. */
export const PATTERN_LEFT_EDGE = 0.46;

/**
 * Lays out the motifs on a jittered grid over the right part of the banner,
 * plus a few faint dots on the left for texture.
 */
export function buildClassroomPattern(seed: string): PatternMotif[] {
  const random = seededRandom(seed || 'classroom');
  const motifs: PatternMotif[] = [];
  const span = 1 - PATTERN_LEFT_EDGE;

  for (let row = 0; row < ROWS; row += 1) {
    for (let col = 0; col < COLS; col += 1) {
      // Thin the grid a little so it reads as scattered, not tiled.
      if (random() < 0.18) continue;
      const x = PATTERN_LEFT_EDGE + ((col + 0.2 + random() * 0.6) / COLS) * span;
      const y = (row + 0.15 + random() * 0.7) / ROWS;
      const roll = random();
      const kind: PatternMotif['kind'] =
        roll < 0.6 ? 'icon' : roll < 0.85 ? 'ring' : 'dot';
      motifs.push({
        kind,
        x,
        y,
        size:
          kind === 'icon'
            ? 20 + Math.round(random() * 14)
            : kind === 'ring'
              ? 14 + Math.round(random() * 12)
              : 5 + Math.round(random() * 4),
        rotate: Math.round((random() - 0.5) * 40),
        // Fainter towards the title side.
        opacity: 0.55 + 0.45 * ((x - PATTERN_LEFT_EDGE) / span),
      });
    }
  }

  for (let i = 0; i < 3; i += 1) {
    motifs.push({
      kind: 'dot',
      x: 0.08 + random() * (PATTERN_LEFT_EDGE - 0.12),
      y: 0.1 + random() * 0.8,
      size: 4 + Math.round(random() * 3),
      rotate: 0,
      opacity: 0.35,
    });
  }
  return motifs;
}

export function ClassroomHeaderPattern({
  seed,
  iconKey,
  color,
  isDark = false,
}: {
  /** Stable per class (e.g. title + icon + theme), so the banner never shuffles. */
  seed: string;
  iconKey?: string | null;
  /** The class colour; motifs use it at low opacity. */
  color: string;
  isDark?: boolean;
}) {
  const motifs = useMemo(() => buildClassroomPattern(seed), [seed]);
  const Icon = getChannelTopicIcon(iconKey);
  // Dark surfaces need a touch more ink for the same visual weight.
  const ink = isDark ? 0.3 : 0.2;

  return (
    <View
      testID="classroom-header-pattern"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.fill}
    >
      {/* Two large soft discs anchor the art to the right, like a banner illustration. */}
      <View
        style={[
          styles.disc,
          { width: 220, height: 220, right: -70, top: -90, backgroundColor: color },
          { opacity: ink * 0.45 },
        ]}
      />
      <View
        style={[
          styles.disc,
          { width: 120, height: 120, right: 40, bottom: -70, backgroundColor: color },
          { opacity: ink * 0.35 },
        ]}
      />

      {motifs.map((motif, index) => {
        const position = {
          left: `${motif.x * 100}%` as const,
          top: `${motif.y * 100}%` as const,
          marginLeft: -motif.size / 2,
          marginTop: -motif.size / 2,
          opacity: ink * motif.opacity,
          transform: [{ rotate: `${motif.rotate}deg` }],
        };
        if (motif.kind === 'icon') {
          return (
            <View key={index} testID="pattern-icon" style={[styles.motif, position]}>
              <Icon size={motif.size} color={color} strokeWidth={1.75} />
            </View>
          );
        }
        return (
          <View
            key={index}
            style={[
              styles.motif,
              position,
              {
                width: motif.size,
                height: motif.size,
                borderRadius: motif.size / 2,
              },
              motif.kind === 'ring'
                ? { borderWidth: 2, borderColor: color }
                : { backgroundColor: color },
            ]}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { ...StyleSheet.absoluteFillObject, overflow: 'hidden' },
  disc: { position: 'absolute', borderRadius: 999 },
  motif: { position: 'absolute' },
});
