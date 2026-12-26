/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from 'vitest';

import {
  getProfilePrivateDetails,
  withProfilePrivateDetails,
} from '@iconicedu/web/lib/profile/queries/private-details.query';

const get = vi.fn();
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get }),
}));

describe('getProfilePrivateDetails', () => {
  it('asks apps/api once for the distinct profiles', async () => {
    get.mockResolvedValueOnce([
      { id: 'p1', city: 'Brooklyn', postal_code: '11201' },
      { id: 'p2', city: null, postal_code: null },
    ]);

    const details = await getProfilePrivateDetails({} as any, ['p1', 'p2', 'p1', '']);

    expect(get).toHaveBeenCalledWith('/profiles', { ids: 'p1,p2' });
    expect(details.get('p1')).toEqual({ city: 'Brooklyn', postalCode: '11201' });
    expect(details.get('p2')).toEqual({ city: null, postalCode: null });
  });

  it('makes no request without profiles', async () => {
    get.mockClear();
    expect((await getProfilePrivateDetails({} as any, [])).size).toBe(0);
    expect(get).not.toHaveBeenCalled();
  });
});

describe('withProfilePrivateDetails', () => {
  it('fills city and postal code, and leaves them empty for profiles not returned', () => {
    const rows = [{ id: 'p1' }, { id: 'p2' }] as any[];
    const merged = withProfilePrivateDetails(
      rows,
      new Map([['p1', { city: 'Brooklyn', postalCode: '11201' }]]),
    );
    expect(merged).toEqual([
      { id: 'p1', city: 'Brooklyn', postal_code: '11201' },
      { id: 'p2', city: null, postal_code: null },
    ]);
  });
});
