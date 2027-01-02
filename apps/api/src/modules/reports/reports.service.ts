import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ORG_PERMISSION_DETAILS,
  REPORT_ADD_ONS,
  REPORT_PERMISSIONS,
  type OrgPermissionKey,
  type ReportCell,
  type ReportFormat,
  type ReportId,
  type ReportQuery,
  type ReportVM,
} from '@iconicedu/shared-types';
import { getLocalDate, minorToMajor } from '@iconicedu/utils';
import { requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import { requireAddOn } from '@iconicedu/api/lib/org/add-ons';
import { toCsv } from '@iconicedu/api/modules/billing/billing-staff-area';
import { BillingStaffAreaService } from '@iconicedu/api/modules/billing/billing-staff-area.service';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  buildOverview,
  buildPeopleReport,
  buildSessionsReport,
  buildTutorsReport,
  type ReportBody,
} from './activity-reports';
import {
  buildEnrollmentsReport,
  buildFinanceHighlights,
  buildFinanceReport,
  buildLearningReport,
} from './business-reports';
import {
  loadAttempts,
  loadAttendance,
  loadBookings,
  loadCharges,
  loadCurrencies,
  loadEnrollments,
  loadFamilyDates,
  loadFamilyLeads,
  loadLessonChanges,
  loadMastery,
  loadPayments,
  loadPeople,
  loadRefunds,
  loadSessions,
  loadSkillScores,
  loadStaffLoad,
  loadSupportResponses,
  loadUnusedCredit,
  type ReportScope,
} from './report-data';
import { reportInstants, resolveReportRange } from './report-range';
import { buildStaffReport } from './staff-reports';

/**
 * The admin reports. Each has its own permission, and all of them need
 * `reports.view`. Money never mixes currencies: a report covers one at a time.
 */
/** A report that belongs to an add-on answers 404 while it is off (ADR-040 §8). */
async function requireReportAddOn(orgId: string, report: ReportId): Promise<void> {
  const addOn = REPORT_ADD_ONS[report];
  if (addOn) await requireAddOn(orgId, addOn);
}

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingStaffAreaService,
  ) {}

  async get(
    authUserId: string,
    orgId: string,
    report: ReportId,
    query: ReportQuery,
    now = new Date(),
  ): Promise<ReportVM> {
    const can = await this.authorize(authUserId, orgId, [REPORT_PERMISSIONS[report]]);
    await requireReportAddOn(orgId, report);
    return this.build(orgId, report, query, can, now);
  }

  /** One table of a report as CSV, with amounts in whole currency units. */
  async csv(
    authUserId: string,
    orgId: string,
    report: ReportId,
    tableId: string,
    query: ReportQuery,
    now = new Date(),
  ): Promise<{ fileName: string; content: string }> {
    const can = await this.authorize(authUserId, orgId, [
      REPORT_PERMISSIONS[report],
      'reports.export',
    ]);
    await requireReportAddOn(orgId, report);
    const data = await this.build(orgId, report, query, can, now);
    const table = data.tables.find(({ id }) => id === tableId);
    if (!table) throw new NotFoundException('That report has no such table.');
    const money = table.columns.some(({ format }) => format === 'money');
    return {
      fileName: `${report}-${table.id}-${data.from}-to-${data.to}${money ? `-${data.currency}` : ''}.csv`,
      content: toCsv(
        table.columns.map(({ label, format }) =>
          format === 'money'
            ? `${label} (${data.currency})`
            : format === 'percent'
              ? `${label} (%)`
              : label,
        ),
        table.rows.map((row) =>
          row.map((cell, index) =>
            csvCell(cell, table.columns[index]!.format, data.currency),
          ),
        ),
      ),
    };
  }

  private async authorize(
    authUserId: string,
    orgId: string,
    permissions: OrgPermissionKey[],
  ) {
    const { permissions: held } = await requireOrgPermission(
      authUserId,
      orgId,
      'reports.view',
    );
    for (const permission of permissions)
      if (!held.includes(permission))
        throw new ForbiddenException(
          `${ORG_PERMISSION_DETAILS[permission].label} permission required`,
        );
    return (permission: OrgPermissionKey) => held.includes(permission);
  }

  private async build(
    orgId: string,
    report: ReportId,
    query: ReportQuery,
    can: (permission: OrgPermissionKey) => boolean,
    now: Date,
  ): Promise<ReportVM> {
    const { timezone, currency: billingCurrency } = await this.settings(orgId, now);
    const today =
      getLocalDate(now.toISOString(), timezone) ?? now.toISOString().slice(0, 10);
    const range = resolveReportRange(query, today);
    const scope: ReportScope = {
      orgId,
      timezone,
      range,
      today,
      instants: reportInstants(range, timezone, now),
    };
    const money =
      report === 'finance' || (report === 'overview' && can('reports.finance'));
    const { currency, currencies } = money
      ? await this.currency(orgId, query.currency, billingCurrency)
      : { currency: null, currencies: [] };
    const { bucket, ...dates } = range;
    return {
      report,
      ...dates,
      bucket,
      timezone,
      currency,
      currencies,
      ...(await this.body(report, scope, currency)),
    };
  }

  private async body(
    report: ReportId,
    scope: ReportScope,
    currency: string | null,
  ): Promise<ReportBody> {
    const { range } = scope;
    const db = this.prisma;
    switch (report) {
      case 'overview': {
        const [sessions, people, finance] = await Promise.all([
          loadSessions(db, scope),
          loadPeople(db, scope),
          currency ? this.finance(scope, currency) : null,
        ]);
        const body = buildOverview(range, { sessions, people });
        if (!finance) return body;
        const highlights = buildFinanceHighlights(range, finance);
        return {
          ...body,
          metrics: [...body.metrics, ...highlights.metrics],
          charts: [...body.charts, ...highlights.charts],
        };
      }
      case 'sessions': {
        const [sessions, attendance] = await Promise.all([
          loadSessions(db, scope),
          loadAttendance(db, scope),
        ]);
        return buildSessionsReport(range, { sessions, attendance });
      }
      case 'people': {
        const [sessions, people, familyDates] = await Promise.all([
          loadSessions(db, scope),
          loadPeople(db, scope),
          loadFamilyDates(db, scope),
        ]);
        return buildPeopleReport(range, { sessions, people, familyDates });
      }
      case 'enrollments': {
        const [enrollments, bookings, changes] = await Promise.all([
          loadEnrollments(db, scope),
          loadBookings(db, scope),
          loadLessonChanges(db, scope),
        ]);
        return buildEnrollmentsReport(range, { enrollments, bookings, changes });
      }
      case 'tutors': {
        const [sessions, people, changes] = await Promise.all([
          loadSessions(db, scope),
          loadPeople(db, scope),
          loadLessonChanges(db, scope),
        ]);
        return buildTutorsReport(range, { sessions, people, changes });
      }
      case 'learning': {
        const [attempts, skills, mastery] = await Promise.all([
          loadAttempts(db, scope),
          loadSkillScores(db, scope),
          loadMastery(db, scope),
        ]);
        return buildLearningReport(range, { attempts, skills, mastery });
      }
      case 'staff': {
        const [staff, families, responses] = await Promise.all([
          loadStaffLoad(db, scope),
          loadFamilyLeads(db, scope),
          loadSupportResponses(db, scope),
        ]);
        return buildStaffReport(range, { staff, families, responses });
      }
      case 'finance': {
        const [finance, unpaid, unusedCredit] = await Promise.all([
          this.finance(scope, currency!),
          this.billing.outstandingRows(db, scope.orgId),
          loadUnusedCredit(db, scope.orgId, currency!),
        ]);
        return buildFinanceReport(range, scope.today, {
          ...finance,
          unpaid: unpaid
            .filter((row) => row.currency === currency)
            .map((row) => ({ dueDate: row.dueDate, amount: Number(row.outstanding) })),
          unusedCredit,
        });
      }
    }
  }

  private async finance(scope: ReportScope, currency: string) {
    const [payments, refunds, charges] = await Promise.all([
      loadPayments(this.prisma, scope, currency),
      loadRefunds(this.prisma, scope, currency),
      loadCharges(this.prisma, scope, currency),
    ]);
    return { payments, refunds, charges };
  }

  /** Days follow the billing time zone, as on the billing pages, so the two agree. */
  private async settings(orgId: string, now: Date) {
    const [row] = await this.prisma.$queryRaw<
      Array<{ timezone: string | null; currency: string | null }>
    >`
      select coalesce(setting.billing_timezone, nullif(btrim(org.timezone), '')) as timezone,
             setting.currency
        from public.orgs org
        left join lateral (
          select billing_timezone, currency from public.org_billing_settings
           where org_id = org.id and effective_from <= ${now}
           order by effective_from desc limit 1
        ) setting on true
       where org.id = ${orgId}::uuid`;
    return { timezone: row?.timezone ?? 'UTC', currency: row?.currency ?? 'USD' };
  }

  private async currency(orgId: string, asked: string | undefined, fallback: string) {
    const used = await loadCurrencies(this.prisma, orgId);
    const currencies = used.includes(fallback) ? used : [fallback, ...used];
    if (asked && !currencies.includes(asked))
      throw new BadRequestException('The organization has not billed in that currency.');
    return { currency: asked ?? fallback, currencies };
  }
}

function csvCell(
  cell: ReportCell,
  format: ReportFormat,
  currency: string | null,
): ReportCell {
  if (typeof cell !== 'number') return cell;
  if (format === 'money' && currency) return minorToMajor(cell, currency);
  return Math.round(cell * 100) / 100;
}
