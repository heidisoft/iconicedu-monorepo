import { readBookingConfiguration } from './booking-configuration';

function readerWith(offering: Record<string, unknown>) {
  return {
    orgBillingSetting: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ id: 'settings-a', billingTimezone: 'UTC' }),
    },
    tutoringClassOffering: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ id: 'offering-a', subjectId: null, ...offering }]),
    },
  } as never;
}

const scope = { orgId: 'org-a', subjectId: 'subject-a', onDate: new Date('2027-01-05') };

describe('readBookingConfiguration', () => {
  it('is not bookable while the offering names no meeting provider', async () => {
    await expect(
      readBookingConfiguration(readerWith({ meetingProvider: null }), scope),
    ).resolves.toBeNull();
  });

  it('is bookable once the offering names one', async () => {
    await expect(
      readBookingConfiguration(readerWith({ meetingProvider: 'zoom' }), scope),
    ).resolves.toMatchObject({ offering: { meetingProvider: 'zoom' } });
  });
});
