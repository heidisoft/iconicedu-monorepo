/**
 * Route inventory for the whole API. Every route must either sit behind
 * AuthGuard or be listed below as intentionally public (with its own access
 * control), and removed routes must stay removed. Adding an endpoint without a
 * guard — or resurrecting a deleted one — fails this suite.
 */
import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { AppModule } from '@iconicedu/api/app.module';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';

// Only routing metadata is inspected. Loading AppModule would otherwise import
// the generated Prisma client, which CI's test job does not generate.
jest.mock('@iconicedu/api/prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

type Ctor = { name: string; prototype: Record<string, unknown> } & object;

function collectControllers(root: unknown) {
  const seen = new Set<unknown>();
  const controllers = new Set<Ctor>();
  const visit = (entry: unknown) => {
    const mod = (entry as { module?: unknown })?.module ?? entry;
    if (!mod || seen.has(mod)) return;
    seen.add(mod);
    const dynamic =
      entry !== mod ? (entry as { imports?: unknown[]; controllers?: Ctor[] }) : {};
    for (const c of [
      ...(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, mod as object) ?? []),
      ...(dynamic.controllers ?? []),
    ])
      controllers.add(c);
    for (const imported of [
      ...(Reflect.getMetadata(MODULE_METADATA.IMPORTS, mod as object) ?? []),
      ...(dynamic.imports ?? []),
    ])
      visit(
        typeof imported?.forwardRef === 'function' ? imported.forwardRef() : imported,
      );
  };
  visit(root);
  return [...controllers];
}

const join = (...parts: Array<string | undefined>) =>
  '/' +
  parts
    .flatMap((p) => (p ?? '').split('/'))
    .filter(Boolean)
    .join('/');

function routeInventory() {
  return collectControllers(AppModule).flatMap((controller) => {
    const base = [].concat(Reflect.getMetadata(PATH_METADATA, controller) ?? '');
    const classGuards = Reflect.getMetadata(GUARDS_METADATA, controller) ?? [];
    return Object.getOwnPropertyNames(controller.prototype).flatMap((name) => {
      const handler = controller.prototype[name];
      if (typeof handler !== 'function') return [];
      const method = Reflect.getMetadata(METHOD_METADATA, handler);
      if (method === undefined) return [];
      const paths = [].concat(Reflect.getMetadata(PATH_METADATA, handler) ?? '');
      const guards = [
        ...classGuards,
        ...(Reflect.getMetadata(GUARDS_METADATA, handler) ?? []),
      ];
      return base.flatMap((b: string) =>
        paths.map((p: string) => ({
          route: `${RequestMethod[method]} ${join(b, p)}`,
          handler: `${controller.name}.${name}`,
          guarded: guards.includes(AuthGuard),
        })),
      );
    });
  });
}

/**
 * Public on purpose. Each of these does its own access control:
 * share-link tokens, per-session checks, guest tokens, or nothing sensitive.
 */
const PUBLIC_ROUTES: Record<string, string> = {
  'GET /healthz': 'liveness probe',
  'POST /:orgRef/webhooks/stripe/accounts':
    "Stripe signature over the raw body, verified with the org's own webhook secret",
  'POST /live-session-webhooks/:provider':
    'Zoom or Daily signature over the raw body, relayed by the web webhook URL',
  'GET /org-directory/default': "a workspace's id, name and address (ADR-038 4d)",
  'GET /org-directory/slug/:slug': "a workspace's id, name and address (ADR-038 4d)",
  'GET /org-directory/id/:id': "a workspace's id, name and address (ADR-038 4d)",
  'POST /accounts/login-eligibility': 'whether an email may sign in (ADR-038 4e)',
  'GET /referrals/offer': 'public referral offer copy',
  'GET /referrals/links/:code': 'resolve a referral code',
  'GET /booking/public/tutor-links/:code': 'a tutor invitation link page (ADR-032)',
  'GET /assessment-deliveries/by-token/:token': 'assessment share link (token)',
  'POST /assessment-sessions': 'start: delivery token or verified, eligible profile',
  'GET /assessment-sessions/:id': 'requireAssessmentSessionAccess',
  'PUT /assessment-sessions/:id/response': 'requireAssessmentSessionAccess',
  'POST /assessment-sessions/:id/submit': 'requireAssessmentSessionAccess',
  'GET /assessment-results/session/:sessionId': 'requireAssessmentSessionAccess',
  'GET /assessment-results/session/:sessionId/reports/:type':
    'requireAssessmentSessionAccess',
  'POST /assessment-results/session/:sessionId/compute': 'requireAssessmentSessionAccess',
  'GET /live-sessions/:sessionId/public-info': 'guest live-session entry',
  'POST /live-sessions/:sessionId/link-info': 'guest live-session entry',
  'POST /live-sessions/:sessionId/admission-status': 'guest admission (token)',
  'POST /live-sessions/:sessionId/waiting-room': 'guest admission (token)',
  'POST /live-sessions/:sessionId/guest-join': 'guest admission (token)',
  'POST /live-sessions/:sessionId/feedback': 'guest feedback (token)',
  'POST /live-sessions/:sessionId/quality-events': 'guest telemetry (token)',
  'POST /live-sessions/:sessionId/audit-events': 'guest telemetry (token)',
  'GET /community-pages':
    'published community pages; checked and agreed to by each author',
  'GET /community-pages/:slug': 'as above, one organization',
  'GET /whiteboards/current': 'whiteboard access token',
  'POST /whiteboards/current/operations': 'whiteboard access token',
  'GET /whiteboards/current/laser': 'whiteboard access token',
  'POST /whiteboards/current/laser': 'whiteboard access token',
  'GET /screen-annotations/guest/:sessionId': 'guest annotation token',
  'POST /screen-annotations/guest/:roomId/operations': 'guest annotation token',
  'POST /screen-annotations/guest/:sessionId/laser': 'guest annotation token',
  'POST /screen-annotations/guest/:sessionId/pointer': 'guest annotation token',
};

/** Removed because they leaked data or were dead code; they must not return. */
const REMOVED_ROUTES = [
  'GET /channels', // listed every org's channels via an unfiltered Prisma query
  'GET /users/me',
  'GET /classes',
];

const routes = routeInventory();

it('discovers the API routes', () => {
  expect(routes.length).toBeGreaterThan(150);
});

it('guards every route that is not intentionally public', () => {
  const unexpected = routes
    .filter((r) => !r.guarded && !r.route.startsWith('POST /internal/'))
    .filter((r) => !(r.route in PUBLIC_ROUTES))
    .map((r) => `${r.route} (${r.handler})`);
  expect(unexpected).toEqual([]);
});

it('keeps the public allowlist accurate (no stale entries)', () => {
  const present = new Set(routes.filter((r) => !r.guarded).map((r) => r.route));
  expect(Object.keys(PUBLIC_ROUTES).filter((route) => !present.has(route))).toEqual([]);
});

it('protects internal dispatch endpoints with a bearer token check', () => {
  const internal = routes.filter((r) => r.route.startsWith('POST /internal/'));
  expect(internal.length).toBeGreaterThan(0);
  for (const r of internal) {
    const [controller, method] = r.handler.split('.');
    const ctor = collectControllers(AppModule).find((c) => c.name === controller)!;
    const source = String(ctor.prototype[method!]);
    // Handlers read the Authorization header and compare it to an INTERNAL_* token.
    expect({ route: r.route, checksAuth: /authorization/i.test(source) }).toEqual({
      route: r.route,
      checksAuth: true,
    });
  }
});

it.each(REMOVED_ROUTES)('does not expose removed route %s', (route) => {
  expect(routes.map((r) => r.route)).not.toContain(route);
});

it('still serves the other /channels routes', () => {
  expect(routes.map((r) => r.route)).toContain('GET /channels/dm-contacts');
});
