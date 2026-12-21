import { ForbiddenException } from '@nestjs/common';
import { REPORT_IDS, REPORT_PERMISSIONS } from '@iconicedu/shared-types';
import { requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import * as data from './report-data';
import { ReportsService } from './reports.service';

jest.mock('@iconicedu/api/lib/auth/org-access', () => ({
  requireOrgPermission: jest.fn(),
}));
jest.mock('@iconicedu/api/prisma/prisma.service', () => ({ PrismaService: class {} }));
jest.mock('@iconicedu/api/modules/billing/billing-staff-area.service', () => ({
  BillingStaffAreaService: class {},
}));
jest.mock('./report-data');
const mockStaffFlag = jest.fn(async () => true);
jest.mock('@iconicedu/api/lib/flags/posthog-openfeature', () => ({
  evaluateApiBooleanFlag: () => mockStaffFlag(),
}));

const NOW = new Date('2026-12-16T15:00:00Z');

function setup(permissions: string[]) {
  jest
    .mocked(requireOrgPermission)
    .mockImplementation(async (_user, _org, permission) => {
      if (!permissions.includes(permission)) throw new ForbiddenException();
      return { permissions } as never;
    });
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([{ timezone: 'UTC', currency: 'USD' }]),
  };
  const billing = { outstandingRows: jest.fn().mockResolvedValue([]) };
  return new ReportsService(prisma as never, billing as never);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockStaffFlag.mockResolvedValue(true);
  for (const load of [
    data.loadSessions,
    data.loadPeople,
    data.loadFamilyDates,
    data.loadAttendance,
    data.loadEnrollments,
    data.loadBookings,
    data.loadLessonChanges,
    data.loadAttempts,
    data.loadSkillScores,
    data.loadMastery,
    data.loadPayments,
    data.loadRefunds,
    data.loadStaffLoad,
    data.loadFamilyLeads,
    data.loadSupportResponses,
  ])
    jest.mocked(load as () => Promise<unknown[]>).mockResolvedValue([]);
  jest.mocked(data.loadUnusedCredit).mockResolvedValue(0);
  jest.mocked(data.loadCurrencies).mockResolvedValue(['CAD', 'USD']);
  jest.mocked(data.loadCharges).mockResolvedValue([
    {
      date: '2026-12-10',
      subjectId: 's',
      subject: 'Math',
      familyId: 'f',
      family: '=Family',
      minutes: 90,
      price: 6000,
      tutorPay: 4000,
    },
  ]);
});

describe('ReportsService', () => {
  it.each(REPORT_IDS.filter((id) => id !== 'overview'))(
    'refuses the %s report without its own permission',
    async (report) => {
      const others = Object.values(REPORT_PERMISSIONS).filter(
        (permission) => permission !== REPORT_PERMISSIONS[report],
      );
      await expect(setup(others).get('u', 'o', report, {}, NOW)).rejects.toThrow(
        ForbiddenException,
      );
      expect(data.loadSessions).not.toHaveBeenCalled();
    },
  );

  it('opens every report, even with nothing in it', async () => {
    const service = setup(Object.values(REPORT_PERMISSIONS));
    for (const report of REPORT_IDS) {
      const result = await service.get('u', 'o', report, {}, NOW);
      expect(result).toMatchObject({ report, from: '2026-11-17', to: '2026-12-16' });
      expect(result.metrics.length).toBeGreaterThan(0);
    }
  });

  it('keeps the dedicated staff report behind its flag', async () => {
    mockStaffFlag.mockResolvedValue(false);
    const service = setup(['reports.view', 'reports.people', 'reports.export']);
    await expect(service.get('u', 'o', 'staff', {}, NOW)).rejects.toThrow(
      'not available',
    );
    await expect(service.csv('u', 'o', 'staff', 'people', {}, NOW)).rejects.toThrow(
      'not available',
    );
    expect(data.loadStaffLoad).not.toHaveBeenCalled();
    // The people report shares its permission and has no flag.
    await expect(service.get('u', 'o', 'people', {}, NOW)).resolves.toBeTruthy();
  });

  it('keeps money off the overview unless the caller may see the finance report', async () => {
    const plain = await setup(['reports.view']).get('u', 'o', 'overview', {}, NOW);
    expect(plain.currency).toBeNull();
    expect(plain.metrics.some(({ format }) => format === 'money')).toBe(false);
    expect(data.loadPayments).not.toHaveBeenCalled();

    const owner = await setup(['reports.view', 'reports.finance']).get(
      'u',
      'o',
      'overview',
      {},
      NOW,
    );
    expect(owner.currency).toBe('USD');
    expect(owner.metrics.map(({ key }) => key)).toContain('collected');
  });

  it('reports one currency at a time, and only ones it has billed in', async () => {
    const service = setup(['reports.view', 'reports.finance']);
    const result = await service.get('u', 'o', 'finance', { currency: 'CAD' }, NOW);
    expect(result).toMatchObject({ currency: 'CAD', currencies: ['CAD', 'USD'] });
    expect(data.loadCharges).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'CAD',
    );
    await expect(
      service.get('u', 'o', 'finance', { currency: 'JPY' }, NOW),
    ).rejects.toThrow('not billed in that currency');
  });

  it('exports a table in whole units, and needs the export permission', async () => {
    const permissions = ['reports.view', 'reports.finance'];
    await expect(
      setup(permissions).csv('u', 'o', 'finance', 'families', {}, NOW),
    ).rejects.toThrow('Export reports permission required');

    const service = setup([...permissions, 'reports.export']);
    const file = await service.csv('u', 'o', 'finance', 'families', {}, NOW);
    expect(file.fileName).toBe('finance-families-2026-11-17-to-2026-12-16-USD.csv');
    expect(file.content.split('\r\n').slice(0, 2)).toEqual([
      'Family,Hours,Revenue (USD),Tutor cost (USD),Margin (USD),Margin share (%)',
      // A name that looks like a formula is made safe for spreadsheets.
      "'=Family,1.5,60,40,20,33.33",
    ]);
    await expect(service.csv('u', 'o', 'finance', 'nope', {}, NOW)).rejects.toThrow(
      'no such table',
    );
  });
});
