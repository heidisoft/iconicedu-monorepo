/** A subject's rate for its base lesson length from an hourly rate, rounded half up. */
export function rateForBaseMinutes(hourlyRateMinor: number, baseMinutes: number) {
  if (!Number.isSafeInteger(hourlyRateMinor) || hourlyRateMinor <= 0)
    throw new RangeError('Invalid hourly rate');
  if (!Number.isInteger(baseMinutes) || baseMinutes <= 0)
    throw new RangeError('Invalid lesson length');
  return Math.round((hourlyRateMinor * baseMinutes) / 60);
}
