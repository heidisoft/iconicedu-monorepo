import { readTourOutcome, tourStorageKey, writeTourOutcome } from './tour-storage';

const mockGet = jest.fn();
const mockSet = jest.fn();
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: (...args: unknown[]) => mockGet(...args),
  setItem: (...args: unknown[]) => mockSet(...args),
}));

const scope = { orgId: 'org-1', profileId: 'profile-1' };

beforeEach(() => {
  mockGet.mockReset().mockResolvedValue(null);
  mockSet.mockReset().mockResolvedValue(undefined);
});

it('scopes keys by tour, version, organization and profile', () => {
  expect(tourStorageKey(scope, 'welcome.guardian', 1)).toBe(
    'tour:welcome.guardian:v1:org-1:profile-1',
  );
  expect(tourStorageKey({ ...scope, profileId: 'child-1' }, 'welcome.child', 2)).toBe(
    'tour:welcome.child:v2:org-1:child-1',
  );
});

it('round-trips an outcome', async () => {
  await writeTourOutcome(scope, 'welcome.staff', 1, 'skipped');
  expect(mockSet).toHaveBeenCalledWith(
    'tour:welcome.staff:v1:org-1:profile-1',
    'skipped',
  );

  mockGet.mockResolvedValueOnce('skipped');
  await expect(readTourOutcome(scope, 'welcome.staff', 1)).resolves.toBe('skipped');
});

it('treats missing or unexpected values as not seen', async () => {
  await expect(readTourOutcome(scope, 'welcome.staff', 1)).resolves.toBeNull();
  mockGet.mockResolvedValueOnce('1');
  await expect(readTourOutcome(scope, 'welcome.staff', 1)).resolves.toBeNull();
});
