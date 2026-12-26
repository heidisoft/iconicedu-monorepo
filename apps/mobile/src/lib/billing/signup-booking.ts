import { fetchBookingOptions } from '@/lib/api/billing';

/** Signup is complete before this check. Booking availability must never hold it open. */
export async function loadSignupBookingOptions(
  profileKind: string | null,
  orgId: string | null,
) {
  if (profileKind !== 'guardian' || !orgId) return null;

  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const options = await Promise.race([
      fetchBookingOptions(orgId, controller.signal),
      new Promise<null>((resolve) => {
        timeout = setTimeout(() => {
          resolve(null);
          controller.abort();
        }, 2500);
      }),
    ]);
    // The API decides by organization and the guardian's billing permissions.
    // New sessions may not have the organization's feature flags cached yet.
    return options?.learners.length && options.subjects.length && options.currency
      ? options
      : null;
  } catch {
    return null;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}
