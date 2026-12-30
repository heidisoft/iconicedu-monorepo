import { render, screen } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import Page from './page';
import { listAdminSessionCompletions } from '@iconicedu/web/lib/api/session-completions';
import { requireAdminOrgContext } from '@iconicedu/web/lib/admin/require-admin-org-context';
import { enableSessionCompletionReports } from '@iconicedu/web/flags';
import { listSchedules } from '@iconicedu/web/lib/api/schedules';

const apiGet = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get: apiGet }),
}));
vi.mock('@iconicedu/web/flags', () => ({
  enableSessionCompletionReports: { run: vi.fn(async () => false) },
}));

vi.mock('@iconicedu/web/lib/api/session-completions', () => ({
  listAdminSessionCompletions: vi.fn(async () => []),
  listOrgRosterForAdmin: vi.fn(async () => []),
}));
vi.mock('@iconicedu/web/lib/api/schedules', () => ({
  listSchedules: vi.fn(async () => []),
}));
vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(async () => ({})),
}));
vi.mock('@iconicedu/web/lib/org/builders/org.builder', () => ({
  buildOrgBySlug: vi.fn(async () => ({ id: 'org' })),
}));
vi.mock('@iconicedu/web/lib/admin/require-admin-org-context', () => ({
  requireAdminOrgContext: vi.fn(async () => ({ ok: true, actorProfileId: 'admin' })),
}));
vi.mock('./session-attendance-dashboard', () => ({
  SessionAttendanceDashboard: ({
    selectedMonth,
    monthOptions,
    allowVerifiedDurationOverride,
    showDisputeDetails,
    showCompletionReports,
  }: {
    selectedMonth: string;
    monthOptions: string[];
    allowVerifiedDurationOverride: boolean;
    showDisputeDetails: boolean;
    showCompletionReports?: boolean;
  }) => (
    <div
      data-testid="dashboard"
      data-verified-duration={String(allowVerifiedDurationOverride)}
      data-dispute-details={String(showDisputeDetails)}
      data-completion-reports={String(Boolean(showCompletionReports))}
    >
      {selectedMonth}|{monthOptions.join(',')}
    </div>
  ),
}));
vi.mock('./completed-sessions-table', () => ({
  CompletedSessionsTable: ({
    allowVerifiedDurationOverride,
    showDisputeDetails,
  }: {
    allowVerifiedDurationOverride: boolean;
    showDisputeDetails: boolean;
  }) => (
    <div
      data-testid="table"
      data-verified-duration={String(allowVerifiedDurationOverride)}
      data-dispute-details={String(showDisputeDetails)}
    />
  ),
}));
vi.mock('@iconicedu/web/components/admin/admin-page-layout', () => ({
  AdminPageShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  AdminPageHeading: () => null,
}));

describe('completed sessions date selection', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-07T12:00:00Z'));
    vi.clearAllMocks();
    vi.mocked(requireAdminOrgContext).mockResolvedValue({
      ok: true,
      actorProfileId: 'admin',
    } as Awaited<ReturnType<typeof requireAdminOrgContext>>);
  });
  afterEach(() => vi.useRealTimers());
  it.each([undefined, 'all', '2020-01', 'invalid', '2027-01'])(
    'uses the API’s bounded default for month %s',
    async (month) => {
      render(
        await Page({
          params: Promise.resolve({ orgSlug: 'i' }),
          searchParams: Promise.resolve({ month }),
        }),
      );
      expect(screen.getByTestId('dashboard')).toHaveTextContent(
        'all|2026-09,2026-08,2026-07,2026-06',
      );
      expect(listAdminSessionCompletions).toHaveBeenCalledWith(
        {},
        { orgId: 'org', completedSince: undefined, completedUntil: undefined },
      );
    },
  );
  it('allows a month intersecting the three-month window for the API to clamp', async () => {
    render(
      await Page({
        params: Promise.resolve({ orgSlug: 'i' }),
        searchParams: Promise.resolve({ month: '2026-06' }),
      }),
    );
    expect(listAdminSessionCompletions).toHaveBeenCalledWith(
      {},
      {
        orgId: 'org',
        completedSince: '2026-06-01T00:00:00.000Z',
        completedUntil: '2026-07-01T00:00:00.000Z',
      },
    );
  });
  it('gives admins the analytics dashboard with duration overrides and dispute details', async () => {
    render(
      await Page({
        params: Promise.resolve({ orgSlug: 'i' }),
        searchParams: Promise.resolve({}),
      }),
    );
    const dashboard = screen.getByTestId('dashboard');
    expect(dashboard).toHaveAttribute('data-verified-duration', 'true');
    expect(dashboard).toHaveAttribute('data-dispute-details', 'true');
    expect(dashboard).toHaveAttribute('data-completion-reports', 'false');
    expect(screen.queryByTestId('table')).not.toBeInTheDocument();
  });
  it('shows completion reports to admins when the flag is on', async () => {
    vi.mocked(enableSessionCompletionReports.run).mockResolvedValueOnce(true);
    render(
      await Page({
        params: Promise.resolve({ orgSlug: 'i' }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(screen.getByTestId('dashboard')).toHaveAttribute(
      'data-completion-reports',
      'true',
    );
    expect(enableSessionCompletionReports.run).toHaveBeenCalledWith({
      identify: { profileId: 'admin' },
    });
  });
  it('keeps non-admins on the table view with the bounded API default', async () => {
    vi.mocked(requireAdminOrgContext).mockResolvedValue({
      ok: false,
      status: 403,
      message: 'Forbidden',
    } as Awaited<ReturnType<typeof requireAdminOrgContext>>);
    render(
      await Page({
        params: Promise.resolve({ orgSlug: 'i' }),
        searchParams: Promise.resolve({ month: '2020-01' }),
      }),
    );
    const table = screen.getByTestId('table');
    expect(table).toHaveAttribute('data-verified-duration', 'false');
    expect(table).toHaveAttribute('data-dispute-details', 'false');
    expect(screen.queryByTestId('dashboard')).not.toBeInTheDocument();
    expect(listAdminSessionCompletions).toHaveBeenCalledWith(
      {},
      { orgId: 'org', completedSince: undefined, completedUntil: undefined },
    );
  });
  it('goes back to a class’s first lesson, reading only that class for an older month', async () => {
    vi.mocked(listSchedules).mockResolvedValueOnce([
      { source_learning_space_id: 'room', start_at: '2025-03-04T10:00:00Z' },
      { source_learning_space_id: 'other', start_at: '2024-01-04T10:00:00Z' },
    ] as never);
    render(
      await Page({
        params: Promise.resolve({ orgSlug: 'i' }),
        searchParams: Promise.resolve({ month: '2025-03', classroom: 'room' }),
      }),
    );
    expect(screen.getByTestId('dashboard')).toHaveTextContent(/^2025-03\|.*,2025-03$/);
    expect(listAdminSessionCompletions).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        completedSince: '2025-03-01T00:00:00.000Z',
        learningSpaceId: 'room',
      }),
    );
    expect(apiGet).toHaveBeenCalledWith(
      '/booking/org/admin/attendance/billing',
      { classroomId: 'room', since: '2025-03-01T00:00:00.000Z' },
      { cache: 'no-store' },
    );
  });
  it('reads who is billed for everyone who records attendance', async () => {
    render(
      await Page({
        params: Promise.resolve({ orgSlug: 'i' }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(apiGet).toHaveBeenCalledWith(
      '/booking/org/admin/attendance/billing',
      {},
      { cache: 'no-store' },
    );
  });
});
