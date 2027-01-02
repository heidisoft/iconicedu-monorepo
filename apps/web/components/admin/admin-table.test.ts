import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ADMIN_DIR = join(__dirname, '../../app/(app)/[orgSlug]/admin');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return name.endsWith('.tsx') && !name.includes('.test.') ? [path] : [];
  });
}

describe('admin tables', () => {
  it('every admin table uses ADMIN_TABLE_CLASS, so none scrolls sideways', () => {
    const offenders = sourceFiles(ADMIN_DIR).flatMap((path) => {
      const source = readFileSync(path, 'utf8');
      const tags = source.match(/<[Tt]able(?=[\s>])[^>]*>/g) ?? [];
      return tags
        .filter((tag) => !tag.includes('ADMIN_TABLE_CLASS'))
        .map(() => path.slice(ADMIN_DIR.length + 1));
    });
    expect(offenders).toEqual([]);
  });
});
