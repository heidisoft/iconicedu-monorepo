import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// These helpers use the service-role key and perform no authorization of their
// own. As server actions ('use server') every export would become a public,
// directly callable endpoint, so they must stay server-only plain functions.
describe('lib/auth/admin-actions', () => {
  const source = readFileSync(join(__dirname, 'admin-actions.ts'), 'utf8');

  it('is not a server-actions module', () => {
    expect(source).not.toMatch(/^\s*['"]use server['"]/m);
  });

  it('cannot be bundled into client code', () => {
    expect(source).toMatch(/^import 'server-only';$/m);
  });
});
