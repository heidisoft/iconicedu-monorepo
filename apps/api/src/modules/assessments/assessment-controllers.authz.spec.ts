/**
 * Every guarded assessment-management handler must run an assessment access
 * check with the *verified* caller (`req.user.id`) before touching its service,
 * and must stop when that check refuses. Handlers are discovered from Nest's
 * routing metadata, so a newly added endpoint is covered automatically and an
 * unchecked one fails this suite.
 */
import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import * as access from '@iconicedu/api/modules/assessments/assessment-access';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { AssessmentTestsController } from '@iconicedu/api/modules/assessment-tests/assessment-tests.controller';
import { AssessmentItemsController } from '@iconicedu/api/modules/assessment-items/assessment-items.controller';
import { AssessmentCurriculumController } from '@iconicedu/api/modules/assessment-curriculum/assessment-curriculum.controller';
import { AssessmentDeliveriesController } from '@iconicedu/api/modules/assessment-deliveries/assessment-deliveries.controller';

jest.mock('@iconicedu/api/modules/assessments/assessment-access', () => {
  const actual = jest.requireActual(
    '@iconicedu/api/modules/assessments/assessment-access',
  );
  return Object.fromEntries(Object.keys(actual).map((key) => [key, jest.fn()]));
});

type Ctor = new (...args: never[]) => object;
const CONTROLLERS: Ctor[] = [
  AssessmentTestsController,
  AssessmentItemsController,
  AssessmentCurriculumController,
  AssessmentDeliveriesController,
];

/** Intentionally public handlers (take an assessment via its share link). */
const PUBLIC_HANDLERS = ['AssessmentDeliveriesController.getDeliveryByToken'];

const AUTH_USER = 'auth-user-1';
const accessMocks = Object.values(access).filter(
  (value): value is jest.Mock =>
    typeof value === 'function' && jest.isMockFunction(value),
);

let events: string[];

function serviceStub() {
  return new Proxy(
    {},
    {
      get: (_target, method) =>
        jest.fn(async () => {
          events.push(`service:${String(method)}`);
          return {};
        }),
    },
  );
}

function handlersOf(controller: Ctor) {
  const proto = controller.prototype as Record<string, unknown>;
  return Object.getOwnPropertyNames(proto)
    .filter((name) => name !== 'constructor' && typeof proto[name] === 'function')
    .filter(
      (name) => Reflect.getMetadata(METHOD_METADATA, proto[name] as object) !== undefined,
    )
    .map((name) => {
      const handler = proto[name] as object;
      const guards = [
        ...(Reflect.getMetadata(GUARDS_METADATA, controller) ?? []),
        ...(Reflect.getMetadata(GUARDS_METADATA, handler) ?? []),
      ];
      return { name, guarded: guards.includes(AuthGuard) };
    });
}

/** Builds handler arguments from the route-argument decorators. */
function argsFor(controller: Ctor, method: string) {
  const meta: Record<string, { index: number; data?: string }> =
    Reflect.getMetadata(ROUTE_ARGS_METADATA, controller, method) ?? {};
  const args: unknown[] = [];
  for (const [key, { index, data }] of Object.entries(meta)) {
    const type = Number(key.split(':')[0]);
    if (type === RouteParamtypes.REQUEST) {
      args[index] = { user: { id: AUTH_USER }, headers: {} };
    } else if (type === RouteParamtypes.PARAM) {
      args[index] = `param-${data}`;
    } else if (type === RouteParamtypes.QUERY) {
      args[index] = data === 'orgId' ? 'org-1' : undefined;
    } else if (type === RouteParamtypes.BODY) {
      args[index] = data ? undefined : { orgId: 'org-1', name: 'Name' };
    }
  }
  return args;
}

const cases = CONTROLLERS.flatMap((controller) =>
  handlersOf(controller).map((handler) => ({ controller, ...handler })),
);
const guardedCases = cases
  .filter((c) => c.guarded)
  .map((c) => [`${c.controller.name}.${c.name}`, c] as const);

beforeEach(() => {
  events = [];
  for (const mock of accessMocks) {
    mock.mockReset();
    mock.mockImplementation(async (...args: unknown[]) => {
      events.push(`check:${args[0]}`);
      return { accountId: 'acc-1', orgId: 'org-1', profileId: null, role: 'staff' };
    });
  }
});

it('discovers the assessment-management handlers', () => {
  expect(guardedCases.length).toBeGreaterThanOrEqual(40);
});

it('only exposes the expected public handlers', () => {
  const unguarded = cases
    .filter((c) => !c.guarded)
    .map((c) => `${c.controller.name}.${c.name}`);
  expect(unguarded).toEqual(PUBLIC_HANDLERS);
});

describe.each(guardedCases)('%s', (_label, { controller, name }) => {
  const call = () => {
    const instance = new controller(serviceStub() as never) as Record<
      string,
      (...args: unknown[]) => Promise<unknown>
    >;
    return instance[name]!(...argsFor(controller, name));
  };

  it('checks assessment access with the verified caller before the service', async () => {
    await call();
    expect(events[0]).toBe(`check:${AUTH_USER}`);
    expect(events.some((event) => event.startsWith('service:'))).toBe(true);
  });

  it('does not reach the service when access is refused', async () => {
    for (const mock of accessMocks) {
      mock.mockRejectedValue(new ForbiddenException());
    }
    await expect(call()).rejects.toBeInstanceOf(ForbiddenException);
    expect(events.some((event) => event.startsWith('service:'))).toBe(false);
  });
});
