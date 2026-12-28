/**
 * ADR-033: gift cards and thank-you notes stay inside the academy. Families and
 * tutors don't swap phone numbers, emails or social handles through them; the
 * academy keeps everyone's details private (ADR-006). This finds the obvious
 * ones so the form can ask the writer to take them out. It is a guard against
 * slips, not a filter against someone set on getting round it.
 */
// One character before the @ is enough to spot an address. Matching the whole name would
// make a long run of text without an @ slow to check.
const EMAIL = /[^\s@]@[^\s@]+\.[a-z]{2,}/i;
// Eight or more digits, allowing spaces, dots, dashes, brackets and a leading +.
const PHONE = /(?:\+|\b)\d(?:[\s().-]*\d){7,}/;
const HANDLE = /(?:^|\s)@[a-z0-9_.]{3,}/i;
const MESSAGING_APP =
  /\b(?:whats\s?app|viber|telegram|signal|imo|wechat|snapchat|insta(?:gram)?)\b/i;

export type ContactDetailKind = 'email' | 'phone' | 'handle' | 'messaging_app';

export function findContactDetails(text: string): ContactDetailKind[] {
  const found: ContactDetailKind[] = [];
  if (EMAIL.test(text)) found.push('email');
  if (PHONE.test(text)) found.push('phone');
  if (HANDLE.test(text.replace(EMAIL, ' '))) found.push('handle');
  if (MESSAGING_APP.test(text)) found.push('messaging_app');
  return found;
}

export const CONTACT_DETAILS_MESSAGE =
  'Please leave out phone numbers, emails and social or messaging handles. The academy keeps everyone’s contact details private.';
