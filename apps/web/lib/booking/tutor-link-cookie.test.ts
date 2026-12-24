import { afterEach, describe, expect, it } from 'vitest';

import { TUTOR_LINK_COOKIE, takeTutorLinkCode } from './tutor-link-cookie';

afterEach(() => {
  document.cookie = `${TUTOR_LINK_COOKIE}=; Max-Age=0; Path=/`;
});

describe('takeTutorLinkCode', () => {
  it('returns the saved code once', () => {
    document.cookie = `${TUTOR_LINK_COOKIE}=ABCDEFGHJKMN; Path=/`;
    expect(takeTutorLinkCode()).toBe('ABCDEFGHJKMN');
    expect(takeTutorLinkCode()).toBeNull();
  });

  it('ignores anything that is not a tutor link code', () => {
    document.cookie = `${TUTOR_LINK_COOKIE}=abc; Path=/`;
    expect(takeTutorLinkCode()).toBeNull();
  });
});
