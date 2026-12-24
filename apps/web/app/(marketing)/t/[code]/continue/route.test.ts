import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from './route';

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createPublicApiClient: () => ({ get: mocks.get }),
}));

const code = 'ABCDEFGHJKMN';
const origin = 'https://academy.example.invalid';
const post = (headers: Record<string, string>, value = code) =>
  POST(new Request(`${origin}/t/${value}/continue`, { method: 'POST', headers }), {
    params: Promise.resolve({ code: value }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue({
    orgSlug: 'test-academy',
    orgName: 'Test Academy',
    tutorName: 'Sam',
    subjects: [],
  });
});

it('keeps the code for after sign-up and starts sign-up at the academy', async () => {
  const response = await post({ origin });
  expect(response.status).toBe(303);
  expect(response.headers.get('location')).toBe(`${origin}/test-academy/get-started`);
  const cookie = response.headers.get('set-cookie') ?? '';
  expect(cookie).toContain(`iconic_tutor_link=${code}`);
  expect(cookie).not.toContain('HttpOnly');
  expect(mocks.get).toHaveBeenCalledWith(`/booking/public/tutor-links/${code}`);
});

it('refuses a post from another site', async () => {
  const response = await post({ origin: 'https://other.example.invalid' });
  expect(response.status).toBe(403);
  expect(mocks.get).not.toHaveBeenCalled();
});

it('refuses a link that no longer works', async () => {
  mocks.get.mockRejectedValue(new Error('gone'));
  expect((await post({ origin })).status).toBe(404);
});

it('refuses something that is not a tutor link code', async () => {
  expect((await post({ origin }, 'short')).status).toBe(404);
  expect(mocks.get).not.toHaveBeenCalled();
});
