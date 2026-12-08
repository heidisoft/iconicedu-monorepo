import { fetchBookingOptions } from '@/lib/api/billing';
import { ApiError } from '@/lib/api/http-client';
import { loadSignupBookingOptions } from './signup-booking';

jest.mock('@/lib/api/billing', () => ({ fetchBookingOptions: jest.fn() }));

const fetchOptions = jest.mocked(fetchBookingOptions);
const options = {
  currency: 'USD',
  learners: [{ learnerProfileId: 'learner-a', displayName: 'Ana', gradeRequired: false }],
  subjects: [{ subjectId: 'math', name: 'Math', paymentOption: 'pay_after' as const }],
};

beforeEach(() => fetchOptions.mockReset());
afterEach(() => jest.useRealTimers());

it('checks the actual organization and returns available options for a new guardian', async () => {
  fetchOptions.mockResolvedValue(options);
  await expect(loadSignupBookingOptions('guardian', 'org-a')).resolves.toEqual(options);
  expect(fetchOptions).toHaveBeenCalledWith('org-a', expect.anything());
});

it('skips booking when it is disabled or there is nothing to book', async () => {
  fetchOptions.mockRejectedValueOnce(new ApiError('Not found', 404));
  fetchOptions.mockResolvedValueOnce({ ...options, subjects: [] });
  await expect(loadSignupBookingOptions('guardian', 'org-a')).resolves.toBeNull();
  await expect(loadSignupBookingOptions('guardian', 'org-a')).resolves.toBeNull();
});

it('does not look up booking for a learner or educator', async () => {
  await expect(loadSignupBookingOptions('child', 'org-a')).resolves.toBeNull();
  await expect(loadSignupBookingOptions('educator', 'org-a')).resolves.toBeNull();
  expect(fetchOptions).not.toHaveBeenCalled();
});

it('continues signup when the booking lookup hangs', async () => {
  jest.useFakeTimers();
  fetchOptions.mockReturnValue(new Promise(() => {}));
  const decision = loadSignupBookingOptions('guardian', 'org-a');
  jest.advanceTimersByTime(2500);
  await expect(decision).resolves.toBeNull();
  expect(fetchOptions.mock.calls[0]?.[1]?.aborted).toBe(true);
});
