import type {
  CheckoutStateVM,
  GiftAdminVM,
  GiftCardDesign,
  GiftOptionsVM,
  GiftsToPassOnVM,
  MarkGiftsPassedOnPayload,
  SaveGiftMomentPayload,
  SendTutorGiftPayload,
  SendTutorGiftResultVM,
  TutorGiftVM,
  UpdateGiftSettingsPayload,
} from '@iconicedu/shared-types';

type QueryParams = Record<string, string | number | boolean | null | undefined>;

type ApiClient = {
  get<T>(
    path: string,
    params?: QueryParams,
    options?: { cache?: RequestCache },
  ): Promise<T>;
  post<T>(path: string, body: unknown): Promise<T>;
  put<T>(path: string, body?: unknown): Promise<T>;
  delete<T>(path: string, body?: unknown): Promise<T>;
};

const NO_STORE = { cache: 'no-store' as const };
const id = encodeURIComponent;

/** Gifts to tutors (ADR-033), apps/api `gifts/:orgId`. */
export function giftsApi(api: ApiClient, orgId: string) {
  const base = `/gifts/${id(orgId)}`;
  return {
    options: () => api.get<GiftOptionsVM>(`${base}/options`, {}, NO_STORE),
    send: (payload: SendTutorGiftPayload) =>
      api.post<SendTutorGiftResultVM>(base, payload),
    checkoutState: (sessionId: string) =>
      api.get<CheckoutStateVM>(`${base}/checkouts/${id(sessionId)}`, {}, NO_STORE),
    sent: () => api.get<TutorGiftVM[]>(`${base}/sent`, {}, NO_STORE),
    received: () => api.get<TutorGiftVM[]>(`${base}/received`, {}, NO_STORE),
    thank: (giftId: string, note: string) =>
      api.post<TutorGiftVM>(`${base}/received/${id(giftId)}/thank-you`, { note }),
  };
}

export type GiftsApi = ReturnType<typeof giftsApi>;

/** Staff: gift settings, seasonal moments, and gifts to pass on with pay. */
export function staffGiftsApi(api: ApiClient, orgId: string) {
  const base = `/gifts/${id(orgId)}/admin`;
  return {
    admin: () => api.get<GiftAdminVM>(base, {}, NO_STORE),
    updateSettings: (payload: UpdateGiftSettingsPayload) =>
      api.put<GiftAdminVM>(`${base}/settings`, payload),
    saveMoment: (payload: SaveGiftMomentPayload) =>
      api.post<GiftAdminVM>(`${base}/moments`, payload),
    removeMoment: (momentId: string) =>
      api.delete<GiftAdminVM>(`${base}/moments/${id(momentId)}`),
    toPassOn: () => api.get<GiftsToPassOnVM>(`${base}/to-pass-on`, {}, NO_STORE),
    markPassedOn: (payload: MarkGiftsPassedOnPayload) =>
      api.post<GiftsToPassOnVM>(`${base}/passed-on`, payload),
  };
}

export type StaffGiftsApi = ReturnType<typeof staffGiftsApi>;

/** How each card looks and what it says on its front. */
export const GIFT_CARD_STYLES: Record<
  GiftCardDesign,
  { label: string; greeting: string; className: string }
> = {
  thank_you: {
    label: 'Thank you',
    greeting: 'Thank you',
    className: 'bg-accent-peach text-accent-peach-foreground',
  },
  festive: {
    label: 'Festive',
    greeting: 'Season’s greetings',
    className: 'bg-accent-coral text-accent-coral-foreground',
  },
  new_year: {
    label: 'New Year',
    greeting: 'Happy New Year',
    className: 'bg-accent-lime text-accent-lime-foreground',
  },
  lantern: {
    label: 'Lantern',
    greeting: 'With light and gratitude',
    className: 'bg-accent-periwinkle text-accent-periwinkle-foreground',
  },
  flowers: {
    label: 'Flowers',
    greeting: 'For a wonderful teacher',
    className: 'bg-accent-pink text-accent-pink-foreground',
  },
  stars: {
    label: 'Stars',
    greeting: 'You’re a star',
    className: 'bg-primary-subtle text-primary',
  },
};

/** A fresh key per attempt, so a double click sends one gift. */
export function newGiftOperationKey() {
  return `gift-${crypto.randomUUID()}`;
}
