import React from 'react';
import { render, screen } from '@testing-library/react-native';
import {
  buildClassroomPattern,
  ClassroomHeaderPattern,
  PATTERN_LEFT_EDGE,
} from './classroom-header-pattern';

jest.mock('@/lib/learning-space-icons', () => ({
  getChannelTopicIcon: () => () => null,
}));

describe('buildClassroomPattern', () => {
  it('is stable for a class, so its banner never reshuffles', () => {
    expect(buildClassroomPattern('teal|square-pi|Algebra')).toEqual(
      buildClassroomPattern('teal|square-pi|Algebra'),
    );
  });

  it('differs between classes', () => {
    expect(buildClassroomPattern('teal|square-pi|Algebra')).not.toEqual(
      buildClassroomPattern('pink|languages|French'),
    );
  });

  it('keeps icons and rings clear of the title on the left', () => {
    const motifs = buildClassroomPattern('amber|earth|Geography');
    const art = motifs.filter((m) => m.kind !== 'dot');
    expect(art.length).toBeGreaterThan(4);
    for (const motif of art) {
      expect(motif.x).toBeGreaterThanOrEqual(PATTERN_LEFT_EDGE);
      expect(motif.x).toBeLessThanOrEqual(1);
    }
  });

  it('stays inside the banner and within a subtle opacity range', () => {
    for (const motif of buildClassroomPattern('')) {
      expect(motif.y).toBeGreaterThan(0);
      expect(motif.y).toBeLessThan(1);
      expect(motif.opacity).toBeGreaterThan(0);
      expect(motif.opacity).toBeLessThanOrEqual(1);
    }
  });
});

describe('ClassroomHeaderPattern', () => {
  it('is decoration only: hidden from assistive tech and never takes touches', () => {
    render(<ClassroomHeaderPattern seed="teal|earth|Geo" color="#3f978f" />);
    const pattern = screen.getByTestId('classroom-header-pattern', {
      includeHiddenElements: true,
    });
    expect(pattern.props.pointerEvents).toBe('none');
    expect(pattern.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(
      screen.getAllByTestId('pattern-icon', { includeHiddenElements: true }).length,
    ).toBeGreaterThan(0);
  });
});
