import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AddOnGuard } from '@iconicedu/api/lib/org/add-ons';
import { CommunityController } from './community.controller';

const handlers = CommunityController.prototype as unknown as Record<string, object>;
const needsAddOn = (name: string) =>
  Reflect.getMetadata('org-add-on', handlers[name]!) === 'community_channels' &&
  (Reflect.getMetadata(GUARDS_METADATA, handlers[name]!) as unknown[]).includes(
    AddOnGuard,
  );

describe('CommunityController add-on (ADR-040 §8, ADR-028 §10)', () => {
  it('keeps a person’s own side open while Community channels is off', () => {
    for (const name of ['mine', 'withdraw', 'answer', 'unblock'])
      expect([name, Reflect.getMetadata('org-add-on', handlers[name]!)]).toEqual([
        name,
        undefined,
      ]);
  });

  it('needs the add-on for everything that adds to the community', () => {
    for (const name of ['block', 'overview', 'decide', 'draft', 'publish', 'unpublish'])
      expect([name, needsAddOn(name)]).toEqual([name, true]);
  });
});
