import { UnauthorizedException } from '@nestjs/common';
import { ClassroomProvisioningDispatchController } from './classroom-provisioning-dispatch.controller';

const original = process.env.INTERNAL_EVENTS_TOKEN;
let calls: string[];
const step = (name: string, result: unknown = { step: name }) =>
  jest.fn(async () => {
    calls.push(name);
    return result;
  });

function setup() {
  const provisioning = step('provisioning', { processed: 2 });
  const controller = new ClassroomProvisioningDispatchController(
    { dispatchDue: provisioning } as never,
    { dispatchDue: step('members') } as never,
    { settleDue: step('checkouts') } as never,
    { sweep: step('lessons') } as never,
    { sweep: step('refunds') } as never,
    { runDueThrottled: step('documents') } as never,
    { sweep: step('payments') } as never,
    { runDue: step('reconciliation') } as never,
  );
  return { controller, provisioning };
}

beforeEach(() => {
  calls = [];
  process.env.INTERNAL_EVENTS_TOKEN = 'token-for-tests';
});
afterAll(() => {
  if (original === undefined) delete process.env.INTERNAL_EVENTS_TOKEN;
  else process.env.INTERNAL_EVENTS_TOKEN = original;
});

it.each([undefined, '', 'token-for-tests', 'Bearer wrong'])(
  'runs nothing for the authorization %p',
  async (authorization) => {
    await expect(setup().controller.dispatch(authorization, {})).rejects.toThrow(
      UnauthorizedException,
    );
    expect(calls).toEqual([]);
  },
);

it.each(['', '  '])('refuses everyone when the token is set to %p', async (token) => {
  process.env.INTERNAL_EVENTS_TOKEN = token;
  await expect(setup().controller.dispatch('Bearer ', {})).rejects.toThrow(
    UnauthorizedException,
  );
  expect(calls).toEqual([]);
});

it('settles checkouts before charging lessons, and charges before billing', async () => {
  const { controller, provisioning } = setup();
  const result = await controller.dispatch('Bearer token-for-tests', {});
  expect(calls).toEqual([
    'provisioning',
    'members',
    'checkouts',
    'lessons',
    'refunds',
    'documents',
    'payments',
    'reconciliation',
  ]);
  expect(provisioning).toHaveBeenCalledWith(
    expect.objectContaining({ leaseOwner: 'classroom-provisioning-dispatch-api' }),
  );
  expect(result).toMatchObject({
    processed: 2,
    checkoutSettlement: { step: 'checkouts' },
    reconciliation: { step: 'reconciliation' },
  });
});

it('still provisions classrooms without the billing services', async () => {
  const controller = new ClassroomProvisioningDispatchController(
    { dispatchDue: step('provisioning', { processed: 1 }) } as never,
    { dispatchDue: step('members') } as never,
  );
  await expect(controller.dispatch('Bearer token-for-tests', {})).resolves.toMatchObject({
    processed: 1,
    lessonOutcomes: undefined,
  });
});
