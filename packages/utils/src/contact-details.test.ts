import { describe, expect, it } from 'vitest';
import { findContactDetails } from './contact-details';

describe('findContactDetails', () => {
  it('allows a warm note with numbers that are not contact details', () => {
    expect(
      findContactDetails(
        'Thank you! Noah read 3 chapters and scored 9/10 in December 2026.',
      ),
    ).toEqual([]);
  });

  it('finds phone numbers in common shapes', () => {
    expect(findContactDetails('Call me on 077 123 4567')).toContain('phone');
    expect(findContactDetails('+94 (77) 123-4567')).toContain('phone');
    expect(findContactDetails('my number 0771234567')).toContain('phone');
  });

  it('finds emails, handles and messaging apps', () => {
    expect(findContactDetails('write to teacher@example.com')).toEqual(['email']);
    expect(findContactDetails('follow @ms_barbara')).toContain('handle');
    expect(findContactDetails('message me on WhatsApp')).toContain('messaging_app');
  });
});
