import { readBookingConfiguration } from './booking-configuration';

function readerWith(classroom: Record<string, unknown> | null) {
  return {
    orgBillingSetting: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ id: 'settings-a', billingTimezone: 'UTC' }),
    },
    tutoringClassOffering: {
      findMany: jest.fn().mockResolvedValue([{ id: 'offering-a', subjectId: null }]),
    },
    orgClassroomDefaults: {
      findUnique: jest.fn().mockResolvedValue(classroom),
    },
  } as never;
}

const scope = { orgId: 'org-a', subjectId: 'subject-a', onDate: new Date('2027-01-05') };

describe('readBookingConfiguration', () => {
  it('is not bookable before Settings → Classrooms is saved', async () => {
    await expect(readBookingConfiguration(readerWith(null), scope)).resolves.toBeNull();
  });

  it('is not bookable while the classroom defaults name no meeting provider', async () => {
    await expect(
      readBookingConfiguration(
        readerWith({ meetingProvider: null, meetingMode: 'video' }),
        scope,
      ),
    ).resolves.toBeNull();
  });

  it('meets on the default provider once the academy names one', async () => {
    await expect(
      readBookingConfiguration(
        readerWith({ meetingProvider: 'zoom', meetingMode: 'audio' }),
        scope,
      ),
    ).resolves.toMatchObject({
      offering: { id: 'offering-a' },
      meeting: { meetingProvider: 'zoom', meetingMode: 'audio' },
    });
  });
});
