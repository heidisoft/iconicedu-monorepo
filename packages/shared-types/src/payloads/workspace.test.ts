import { describe, expect, it } from 'vitest';
import {
  normalizeWorkspaceSlug,
  RESERVED_WORKSPACE_SLUGS,
  workspaceSlugError,
  WORKSPACE_SLUG_MAX_LENGTH,
} from './workspace';

describe('normalizeWorkspaceSlug', () => {
  it.each([
    ['  Bright Minds Tutoring ', 'bright-minds-tutoring'],
    ['Maths & More!', 'maths-more'],
    ['--a---b--', 'a-b'],
    ['École 42', 'cole-42'],
    ['!!!', ''],
  ])('turns %j into %j', (typed, slug) => {
    expect(normalizeWorkspaceSlug(typed)).toBe(slug);
  });

  it('does not end in a hyphen where a long name is cut', () => {
    const start = 'a'.repeat(WORKSPACE_SLUG_MAX_LENGTH - 1);
    expect(normalizeWorkspaceSlug(`${start} more`)).toBe(start);
  });
});

describe('workspaceSlugError', () => {
  it('accepts what normalizing gives', () => {
    expect(workspaceSlugError(normalizeWorkspaceSlug('Bright Minds'))).toBeNull();
  });

  it.each(['', 'Bright', 'a b', '-a', 'a--b', 'a'.repeat(WORKSPACE_SLUG_MAX_LENGTH + 1)])(
    'refuses %j',
    (slug) => {
      expect(workspaceSlugError(slug)).toContain('lowercase letters');
    },
  );

  it('refuses every reserved address', () => {
    for (const slug of RESERVED_WORKSPACE_SLUGS)
      expect(workspaceSlugError(slug)).toContain('reserved');
  });
});
