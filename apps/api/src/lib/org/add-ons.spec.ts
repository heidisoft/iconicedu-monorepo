import { NotFoundException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { AddOnGuard, loadEnabledAddOns, RequiresAddOn } from './add-ons';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));

const ORG = '00000000-0000-4000-8000-00000000000a';

function fakeClient(addOns: string[]) {
  const chain: Record<string, jest.Mock> = {};
  chain.select = jest.fn(() => chain);
  chain.eq = jest.fn(() => chain);
  chain.returns = jest
    .fn()
    .mockResolvedValue({ data: addOns.map((add_on) => ({ add_on })), error: null });
  const client = { from: jest.fn(() => chain) };
  (createSupabaseServiceClient as jest.Mock).mockReturnValue(client);
  return client;
}

class Marked {
  @RequiresAddOn('tutor_gifts')
  handler() {}
  plain() {}
}

function context(
  handler: () => void,
  orgId?: string,
  where: 'params' | 'query' | 'body' = 'params',
): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => Marked,
    switchToHttp: () => ({ getRequest: () => ({ [where]: { orgId } }) }),
  } as unknown as ExecutionContext;
}

describe('org add-ons', () => {
  const guard = new AddOnGuard(new Reflector());
  beforeEach(() => jest.clearAllMocks());

  it('keeps only known add-ons', async () => {
    const client = fakeClient(['tutor_gifts', 'retired_thing']);
    await expect(loadEnabledAddOns(client as never, ORG)).resolves.toEqual([
      'tutor_gifts',
    ]);
  });

  it('lets an unmarked route through without a lookup', async () => {
    const client = fakeClient([]);
    await expect(guard.canActivate(context(Marked.prototype.plain, ORG))).resolves.toBe(
      true,
    );
    expect(client.from).not.toHaveBeenCalled();
  });

  it('answers 404 when the add-on is off', async () => {
    fakeClient([]);
    await expect(
      guard.canActivate(context(Marked.prototype.handler, ORG)),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('answers 404 for a path without a valid org id', async () => {
    fakeClient(['tutor_gifts']);
    await expect(
      guard.canActivate(context(Marked.prototype.handler, 'not-a-uuid')),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each(['query', 'body'] as const)(
    'finds the organization in the %s',
    async (where) => {
      const client = fakeClient(['tutor_gifts']);
      await expect(
        guard.canActivate(context(Marked.prototype.handler, ORG, where)),
      ).resolves.toBe(true);
      expect(client.from).toHaveBeenCalledWith('org_add_ons');
      fakeClient([]);
      await expect(
        guard.canActivate(context(Marked.prototype.handler, ORG, where)),
      ).rejects.toBeInstanceOf(NotFoundException);
    },
  );

  it('answers 404 for a route that names no organization', async () => {
    fakeClient(['tutor_gifts']);
    await expect(
      guard.canActivate(context(Marked.prototype.handler, undefined)),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lets the route through when the add-on is on', async () => {
    fakeClient(['tutor_gifts']);
    await expect(guard.canActivate(context(Marked.prototype.handler, ORG))).resolves.toBe(
      true,
    );
  });
});
