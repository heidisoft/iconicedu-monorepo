import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { RESERVED_WORKSPACE_SLUGS } from '@iconicedu/shared-types';

import { withRequestWorkspace } from './request-workspace';

const HEADER = 'x-iconicedu-workspace';

function workspaceFor(pathname: string, headers: Record<string, string> = {}) {
  return withRequestWorkspace({
    headers: new Headers(headers),
    nextUrl: new URL(`http://localhost:3000${pathname}`),
  } as never).get(HEADER);
}

describe('withRequestWorkspace', () => {
  it('names the workspace of the page', () => {
    expect(workspaceFor('/north/admin/users')).toBe('north');
    expect(workspaceFor('/')).toBeNull();
  });

  it('names the workspace of the page that called the API', () => {
    const referer = 'http://localhost:3000/north/s/channel-1?tab=files';
    expect(workspaceFor('/api/messages/pins', { referer })).toBe('north');
    expect(workspaceFor('/api/messages/pins')).toBeNull();
    expect(workspaceFor('/api/messages/pins', { referer: 'nonsense' })).toBeNull();
  });

  it('replaces a value sent by the browser', () => {
    expect(workspaceFor('/north', { [HEADER]: 'other' })).toBe('north');
    expect(workspaceFor('/api/x', { [HEADER]: 'other' })).toBeNull();
  });
});

it('reserves every path the app already uses, so no workspace can hide behind one', () => {
  const app = path.resolve(__dirname, '../../app');
  const routes = ['', '(app)', '(auth)', '(marketing)', '(public)'].flatMap((group) =>
    readdirSync(path.join(app, group), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map(({ name }) => name)
      // Groups, parameters, private folders, and names no workspace address can have.
      .filter((name) => /^[a-z0-9-]+$/.test(name)),
  );
  const pages = routes.filter((name) => !['actions', 'shared'].includes(name));
  expect(pages.filter((name) => !RESERVED_WORKSPACE_SLUGS.includes(name))).toEqual([]);
});
