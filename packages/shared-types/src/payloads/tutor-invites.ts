/**
 * ADR-032 Phase 3: a tutor's own invitation link, `/t/<code>`. The code is a
 * tutor-issued `tutor_booking_codes` row, so the link ends in the normal Book a
 * class flow narrowed to the tutor.
 */

/** Tutor-issued codes: long enough that guessing one isn't practical. */
export const TUTOR_LINK_CODE_PATTERN = /^[A-Z0-9]{12}$/;

export function isTutorLinkCode(value: unknown): value is string {
  return typeof value === 'string' && TUTOR_LINK_CODE_PATTERN.test(value);
}

/** The path of a tutor's invitation link, on the web app's own origin. */
export function tutorLinkPath(code: string) {
  return `/t/${encodeURIComponent(code)}`;
}

export interface TutorInviteLinkVM {
  codeId: string;
  code: string;
  /** ISO time. */
  issuedAt: string;
}

/** What a tutor sees under Invite: whether they may, and their link if they have one. */
export interface MyTutorInviteVM {
  /** The academy lets this tutor invite families. */
  allowed: boolean;
  link: TutorInviteLinkVM | null;
  /** Families who booked through any of this tutor's links. */
  familiesBooked: number;
}

/** A tutor's link on their admin page. */
export interface StaffTutorInviteVM {
  link: TutorInviteLinkVM | null;
  familiesBooked: number;
  canRevoke: boolean;
}

/** What `/t/<code>` shows before anyone signs in. */
export interface TutorLinkLandingVM {
  tutorName: string;
  subjects: string[];
  orgSlug: string;
  orgName: string;
}

export const TUTOR_INVITE_COPY = {
  notAllowed:
    'Your academy hasn’t turned on invitations for you. Ask them if you’d like to invite families yourself.',
  noLink:
    'Create a link to share with a family. Anyone with it can sign up and book a weekly time with you.',
  /** Sent by the tutor, so it speaks as them. */
  shareText: 'Book weekly lessons with me: sign up with this link and pick a time.',
  familiesBooked: (count: number) =>
    count === 1
      ? '1 family booked through your link.'
      : `${count} families booked through your link.`,
  replaceWarning: 'A new link stops the old one at once.',
  revoked: 'Link turned off. Anyone who opens it is told it no longer works.',
} as const;
