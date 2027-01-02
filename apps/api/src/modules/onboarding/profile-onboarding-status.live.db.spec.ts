import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { ProfileOnboardingStatusService } from './profile-onboarding-status.service';

const describeLive = liveTestsEnabled ? describe : describe.skip;

/**
 * The per-profile onboarding status moved from the web's table read to the API
 * (ADR-038). It reads with the caller's session, so row-level security still
 * lets only the profile's owner (or an org admin) see or change it.
 */
describeLive('profile onboarding status stays with its owner (live)', () => {
  let world: LiveConversations;
  let tutor: Person, otherTutor: Person;
  const status = new ProfileOnboardingStatusService();

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    [tutor, otherTutor] = await Promise.all([
      world.person('educator', { name: 'Tutor' }),
      world.person('educator', { name: 'Other tutor' }),
    ]);
  }, 60_000);
  afterAll(async () => {
    await world?.stop();
  }, 60_000);

  it('saves and reads the owner’s own status, moving it on with each save', async () => {
    await expect(status.get(tutor.token, tutor.profileId)).resolves.toBeNull();

    const first = await status.save(tutor.token, {
      profileId: tutor.profileId,
      orgId: world.orgId,
      currentStep: 'educator-profile',
      completed: false,
    });
    expect(first).toMatchObject({
      profileId: tutor.profileId,
      currentStep: 'educator-profile',
      completed: false,
    });

    const done = await status.save(tutor.token, {
      profileId: tutor.profileId,
      orgId: world.orgId,
      currentStep: null,
      lastCompletedStep: 'educator-profile',
      completed: true,
    });
    expect(done.id).toBe(first.id);
    await expect(status.get(tutor.token, tutor.profileId)).resolves.toMatchObject({
      currentStep: null,
      lastCompletedStep: 'educator-profile',
      completed: true,
    });
  });

  it('hides another member’s status and refuses to write it', async () => {
    await expect(status.get(otherTutor.token, tutor.profileId)).resolves.toBeNull();
    await expect(
      status.save(otherTutor.token, {
        profileId: tutor.profileId,
        orgId: world.orgId,
        currentStep: 'profile',
        completed: false,
      }),
    ).rejects.toThrow();
  });

  it('refuses a step that is not an onboarding step', async () => {
    await expect(
      status.save(tutor.token, {
        profileId: tutor.profileId,
        orgId: world.orgId,
        currentStep: 'pay-me',
      }),
    ).rejects.toThrow('currentStep is not an onboarding step');
  });
});
