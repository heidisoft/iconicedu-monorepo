import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type PrismaClient } from '@prisma/client';
import { formatMinorMoney, isCurrencyCode } from '@iconicedu/utils';
import { parseGradeLevel, payRequestSummary } from '@iconicedu/shared-types';
import type {
  ApproveTutorPayRequestPayload,
  DeclineTutorPayRequestPayload,
  SubmitTutorPayRequestPayload,
  TutorPayLinePayload,
  TutorPayOptionsVM,
  TutorPayRequestSubjectVM,
  TutorPayRequestVM,
} from '@iconicedu/shared-types';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { requireBillingStaff } from './require-billing-staff';
import { PriceTableService } from './price-table.service';
import { rangePerHour, readTutorRateRange } from './tutor-rate-bounds';
import { SupportCasesService } from '@iconicedu/api/modules/support/support-cases.service';
import { readTeachingSubjects } from './teaching-subjects';
import { monthOf, payCurrencyFor } from './tutor-pay-fx';
import { assertPayCurrencyChangeAllowed } from './tutor-pay-currency-guard';
import {
  notifyPayRequestDecided,
  notifyPayRequestSubmitted,
} from './tutor-pay-request-notices';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';

const REQUEST_SOURCE = 'billing-api';
/** Hourly rates above this (in minor units) are a typing mistake, not a rate. */
const MAX_HOURLY_MINOR = 2_000_000_000;

type Row = Prisma.TutorPayRequestGetPayload<object>;
type Db = Pick<PrismaClient, 'tutorPayRequest' | 'orgBillingSetting' | '$queryRaw'>;

/** A different rate as it is stored: the names are looked up when it is read. */
type PayLine = {
  subjectId: string;
  gradeIds: string[] | null;
  hourlyRateMinor: number;
};
interface Ask {
  hourlyRateMinor: number | null;
  lines: PayLine[];
}
type Subject = Awaited<ReturnType<typeof readTeachingSubjects>>[number];

/** The same key the catalog stores for a subject's name. */
const subjectKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const storedLines = (row: Pick<Row, 'lines'>) => row.lines as unknown as PayLine[];

function requireCurrency(value: string) {
  const currency = value.trim().toUpperCase();
  if (!isCurrencyCode(currency)) throw new BadRequestException('Unknown currency');
  return currency;
}

function requireHourly(value: number) {
  if (!Number.isSafeInteger(value) || value <= 0 || value > MAX_HOURLY_MINOR)
    throw new BadRequestException('Enter an hourly rate above zero');
  return value;
}

async function billingCurrencyOf(
  db: Pick<PrismaClient, 'orgBillingSetting'>,
  orgId: string,
) {
  const setting = await db.orgBillingSetting.findFirst({
    where: { orgId, effectiveFrom: { lte: new Date() } },
    orderBy: { effectiveFrom: 'desc' },
    select: { currency: true },
  });
  return setting?.currency ?? 'USD';
}

/** The different rates asked for, each for a subject the tutor teaches and each grade once. */
function requireLines(
  lines: readonly TutorPayLinePayload[] | undefined,
  subjects: readonly Subject[],
): PayLine[] {
  const seen = new Set<string>();
  return (lines ?? []).map((line) => {
    const subject = subjects.find((entry) =>
      line.subjectId
        ? entry.subjectId === line.subjectId
        : subjectKey(entry.subject) === subjectKey(line.subject ?? ''),
    );
    if (!subject)
      throw new BadRequestException(
        line.subject
          ? `${line.subject} isn’t one of the academy’s subjects you teach, so it can’t have its own rate`
          : 'That is not a subject this tutor teaches',
      );
    const gradeIds =
      line.gradeIds?.map((gradeId) => {
        const grade = parseGradeLevel(gradeId);
        if (!grade) throw new BadRequestException('Choose a grade from the list');
        return grade;
      }) ?? null;
    if (gradeIds && !gradeIds.length)
      throw new BadRequestException('Choose at least one grade, or all grades');
    for (const gradeId of gradeIds ?? ['']) {
      const key = `${subject.subjectId}|${gradeId}`;
      if (seen.has(key))
        throw new BadRequestException(
          `${subject.subject} has two rates for the same grade`,
        );
      seen.add(key);
    }
    return {
      subjectId: subject.subjectId,
      gradeIds,
      hourlyRateMinor: requireHourly(line.hourlyRateMinor),
    };
  });
}

/** Adds rates asked for later to a request still waiting, replacing the grades they cover. */
function mergeLines(before: readonly PayLine[], added: readonly PayLine[]): PayLine[] {
  const kept = before.flatMap((line) => {
    const same = added.filter((entry) => entry.subjectId === line.subjectId);
    if (!line.gradeIds) return same.some((entry) => !entry.gradeIds) ? [] : [line];
    const gradeIds = line.gradeIds.filter(
      (grade) => !same.some((entry) => entry.gradeIds?.includes(grade)),
    );
    return gradeIds.length ? [{ ...line, gradeIds }] : [];
  });
  return [...kept, ...added];
}

/** Every rate asked for with the subject it is for: the general one where no line covers all grades. */
function ratesBySubject(ask: Ask, subjects: readonly Subject[]) {
  return subjects.flatMap((subject) => {
    const lines = ask.lines.filter((line) => line.subjectId === subject.subjectId);
    const general =
      ask.hourlyRateMinor !== null && !lines.some((line) => !line.gradeIds)
        ? [{ gradeIds: null, hourlyRateMinor: ask.hourlyRateMinor }]
        : [];
    return [...general, ...lines].map(({ gradeIds, hourlyRateMinor }) => ({
      subjectId: subject.subjectId,
      subject: subject.subject,
      gradeIds,
      hourlyRateMinor,
    }));
  });
}

type SubjectNames = ReadonlyMap<string, string>;

async function readSubjectNames(
  db: Pick<PrismaClient, '$queryRaw'>,
  orgId: string,
  rows: readonly Row[],
): Promise<SubjectNames> {
  const ids = [...new Set(rows.flatMap(storedLines).map((line) => line.subjectId))];
  if (!ids.length) return new Map();
  const subjects = await db.$queryRaw<Array<{ id: string; subject: string }>>`
    select id::text as id, subject from public.org_subject_catalog
     where org_id = ${orgId}::uuid and id = any(${ids}::uuid[])
  `;
  return new Map(subjects.map(({ id, subject }) => [id, subject]));
}

function toVM(
  row: Row,
  billingCurrency: string,
  tutorDisplayName: string | null,
  names: SubjectNames,
): TutorPayRequestVM {
  return {
    id: row.id,
    tutorProfileId: row.tutorProfileId,
    tutorDisplayName,
    currency: row.currency,
    hourlyRateMinor: row.hourlyRateMinor === null ? null : Number(row.hourlyRateMinor),
    lines: storedLines(row).map((line) => ({
      ...line,
      subject: names.get(line.subjectId) ?? 'Subject no longer offered',
    })),
    needsReview: row.needsReview,
    note: row.note,
    status: row.status as TutorPayRequestVM['status'],
    createdAt: row.createdAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null,
    decisionReason: row.decisionReason,
    approvedCurrency: row.approvedCurrency,
    approvedHourlyRateMinor:
      row.approvedHourlyRateMinor === null ? null : Number(row.approvedHourlyRateMinor),
    approvedEffectiveMonth: row.approvedEffectiveMonth?.toISOString().slice(0, 7) ?? null,
    billingCurrency,
  };
}

/** A tutor's newest pay request that wasn't replaced, for the staff Rates tab. */
export async function readLatestPayRequest(
  db: Db,
  orgId: string,
  tutorProfileId: string,
): Promise<TutorPayRequestVM | null> {
  const row = await db.tutorPayRequest.findFirst({
    where: { orgId, tutorProfileId, status: { not: 'replaced' } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  if (!row) return null;
  return toVM(
    row,
    await billingCurrencyOf(db, orgId),
    null,
    await readSubjectNames(db, orgId, [row]),
  );
}

/**
 * What a tutor asks to be paid (ADR-026 step 2c, ADR-043 §2): a currency, one hourly rate
 * for everything they teach, and different ones by subject or grade. A rate must be in the
 * academy's range. Staff approve it, or it is approved at once where the range needs no
 * approval; with no range to check it against, staff review it and a support case opens.
 */
@Injectable()
export class TutorPayRequestsService {
  private readonly logger = new Logger(TutorPayRequestsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly prices: PriceTableService,
    private readonly cases: SupportCasesService,
  ) {}

  /** The academy's ranges, so the page can show them before a tutor types a rate. */
  async options(
    authUserId: string,
    orgId: string,
    now = new Date(),
  ): Promise<TutorPayOptionsVM> {
    const tutor = await this.requireTutor(authUserId, orgId);
    const rows = await this.prisma.tutoringRateBound.findMany({
      where: { orgId, subjectId: null, effectiveFrom: { lte: now } },
      orderBy: { effectiveFrom: 'desc' },
      select: {
        currency: true,
        minimum: true,
        maximum: true,
        allowTutorSubmission: true,
      },
    });
    // The latest range in each currency is the one in force.
    const ranges = rows.filter(
      (row, index) =>
        rows.findIndex((other) => other.currency === row.currency) === index,
    );
    return {
      ranges: ranges.map((range) => ({
        currency: range.currency,
        minimumMinor: range.minimum,
        maximumMinor: range.maximum,
      })),
      canAsk:
        !ranges.length ||
        ranges.some((range) => range.allowTutorSubmission) ||
        !(await this.hasApprovedRate(orgId, tutor.profileId)),
    };
  }

  async own(authUserId: string, orgId: string): Promise<TutorPayRequestVM | null> {
    const tutor = await this.requireTutor(authUserId, orgId);
    return readLatestPayRequest(this.prisma, orgId, tutor.profileId);
  }

  /**
   * Asking again replaces a request still waiting. Rates for some subjects or grades only
   * are added to it, so asking for one more doesn't lose the first.
   */
  async submit(
    authUserId: string,
    orgId: string,
    input: SubmitTutorPayRequestPayload,
    accessToken: string,
    now = new Date(),
  ): Promise<TutorPayRequestVM> {
    const tutor = await this.requireTutor(authUserId, orgId);
    const currency = requireCurrency(input.currency);
    const note = input.note?.trim() || null;
    const today = new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);
    const billingCurrency = await billingCurrencyOf(this.prisma, orgId);
    const subjects = await readTeachingSubjects(
      this.prisma,
      orgId,
      tutor.profileId,
      today,
    );
    const asked: Ask = {
      hourlyRateMinor:
        input.hourlyRateMinor === undefined ? null : requireHourly(input.hourlyRateMinor),
      lines: requireLines(input.lines, subjects),
    };
    if (asked.hourlyRateMinor === null && !asked.lines.length)
      throw new BadRequestException('Enter an hourly rate');
    const policy = await this.checkRanges(orgId, currency, asked, subjects, today);
    if (policy.closed && (await this.hasApprovedRate(orgId, tutor.profileId)))
      throw new BadRequestException(
        'The academy sets tutors’ rates. Ask them if you’d like yours changed',
      );

    const row = await this.prisma.$transaction(async (tx) => {
      const waiting = await tx.tutorPayRequest.findFirst({
        where: { orgId, tutorProfileId: tutor.profileId, status: 'pending' },
      });
      const adds = asked.hourlyRateMinor === null && waiting?.currency === currency;
      const ask: Ask = adds
        ? {
            hourlyRateMinor:
              waiting.hourlyRateMinor === null ? null : Number(waiting.hourlyRateMinor),
            lines: mergeLines(storedLines(waiting), asked.lines),
          }
        : asked;
      await tx.tutorPayRequest.updateMany({
        where: { orgId, tutorProfileId: tutor.profileId, status: 'pending' },
        data: { status: 'replaced' },
      });
      const created = await tx.tutorPayRequest.create({
        data: {
          orgId,
          tutorProfileId: tutor.profileId,
          currency,
          hourlyRateMinor:
            ask.hourlyRateMinor === null ? null : BigInt(ask.hourlyRateMinor),
          lines: ask.lines as unknown as Prisma.InputJsonValue,
          needsReview: policy.needsReview || (adds && waiting.needsReview),
          note: note ?? (adds ? waiting.note : null),
          createdByAccountId: tutor.accountId,
        },
      });
      await recordBillingAudit(tx, {
        orgId,
        actorId: tutor.accountId,
        actorKind: 'tutor',
        action: 'tutor_pay_request_submitted',
        targetId: created.id,
        reason: note ?? 'Pay the tutor asked for',
        requestSource: REQUEST_SOURCE,
        beforeValues: {},
        afterValues: { currency, ...ask, needsReview: created.needsReview },
      });
      if (!policy.automatic)
        await notifyPayRequestSubmitted(tx, orgId, created, tutor.accountId);
      return created;
    });

    if (policy.automatic) {
      const approved = await this.approveAutomatically(orgId, row, tutor.accountId, now);
      if (approved) return approved;
    }
    const names = await readSubjectNames(this.prisma, orgId, [row]);
    const request = toVM(row, billingCurrency, null, names);
    if (row.needsReview)
      await this.cases.open({
        authUserId,
        accessToken,
        orgId,
        profileId: tutor.profileId,
        category: 'tutor_pay',
        content: [
          `I’d like to be paid in ${currency}. The academy has no rate range in that currency yet, so please review what I asked for:`,
          ...payRequestSummary(request, formatMinorMoney).map((line) => `• ${line}`),
          ...(note ? [note] : []),
        ].join('\n'),
      });
    return request;
  }

  /**
   * Holds every rate to the range of the subject it is for: the subject's own, else the
   * academy's. A rate with no range is for staff to review.
   */
  private async checkRanges(
    orgId: string,
    currency: string,
    ask: Ask,
    subjects: readonly Subject[],
    today: Date,
  ) {
    // Before a tutor has a subject from the catalog, the academy's range is the one there is.
    const rates: Array<{
      subject: Subject | null;
      hourlyRateMinor: number;
    }> = subjects.length
      ? ratesBySubject(ask, subjects).map((rate) => ({
          ...rate,
          subject: subjects.find((subject) => subject.subjectId === rate.subjectId)!,
        }))
      : [{ subject: null, hourlyRateMinor: ask.hourlyRateMinor! }];
    const policy = {
      needsReview: false,
      /** The academy doesn't take proposals for some of it. */
      closed: false,
      automatic: subjects.length > 0,
    };
    for (const { subject, hourlyRateMinor } of rates) {
      const range = await readTutorRateRange(this.prisma.tutoringRateBound, {
        orgId,
        subjectId: subject?.subjectId ?? null,
        currency,
        effectiveFrom: today,
      });
      if (!range) {
        policy.needsReview = true;
        policy.automatic = false;
        continue;
      }
      const hourly = rangePerHour(range, subject?.baseMinutes ?? 60);
      if (hourlyRateMinor < hourly.minimumMinor || hourlyRateMinor > hourly.maximumMinor)
        throw new BadRequestException(
          `${subject && range.subjectId ? `${subject.subject} pays` : 'The academy pays'} ${formatMinorMoney(hourly.minimumMinor, currency)} to ${formatMinorMoney(hourly.maximumMinor, currency)} an hour. Enter a rate in that range`,
        );
      if (!range.allowTutorSubmission) policy.closed = true;
      if (!range.allowTutorSubmission || range.requireStaffApproval)
        policy.automatic = false;
    }
    return policy;
  }

  /**
   * ADR-043 §2: approves a rate inside a range that needs no approval. What only staff can
   * settle, such as a new currency while families have the tutor booked, waits for them.
   */
  private async approveAutomatically(
    orgId: string,
    row: Row,
    tutorAccountId: string,
    now: Date,
  ): Promise<TutorPayRequestVM | null> {
    try {
      const { request } = await this.applyApproval({
        orgId,
        requestId: row.id,
        actor: { kind: 'tutor', accountId: tutorAccountId },
        currency: row.currency,
        effectiveMonth: now.toISOString().slice(0, 7),
        reason: 'Inside the academy’s range, which needs no approval',
        now,
      });
      return request;
    } catch (error) {
      if (!(error instanceof HttpException)) throw error;
      this.logger.warn(`Pay request ${row.id} waits for staff: ${error.message}`);
      await notifyPayRequestSubmitted(this.prisma, orgId, row, tutorAccountId);
      return null;
    }
  }

  private async hasApprovedRate(orgId: string, tutorProfileId: string) {
    const rate = await this.prisma.tutoringPricingSetting.findFirst({
      where: { orgId, tutorProfileId, kind: 'tutor_rate', approvedAt: { not: null } },
      select: { id: true },
    });
    return Boolean(rate);
  }

  async listPending(
    authUserId: string,
    orgId: string,
    now = new Date(),
  ): Promise<TutorPayRequestVM[]> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const rows = await this.prisma.tutorPayRequest.findMany({
      where: { orgId, status: 'pending' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });
    if (!rows.length) return [];
    const names = await this.prisma.$queryRaw<Array<{ id: string; name: string | null }>>`
      select id::text as id, display_name as name from public.profiles
       where org_id = ${orgId}::uuid
         and id = any(${rows.map((row) => row.tutorProfileId)}::uuid[])
    `;
    const billingCurrency = await billingCurrencyOf(this.prisma, orgId);
    // The subjects each tutor teaches, so staff can set a rate per subject.
    const today = new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);
    const subjects = new Map<string, TutorPayRequestSubjectVM[]>();
    for (const tutorProfileId of new Set(rows.map((row) => row.tutorProfileId))) {
      const taught = await readTeachingSubjects(
        this.prisma,
        orgId,
        tutorProfileId,
        today,
      );
      subjects.set(
        tutorProfileId,
        taught.map((subject) => ({
          subjectId: subject.subjectId,
          subject: subject.subject,
          baseMinutes: subject.baseMinutes ?? 60,
        })),
      );
    }
    const subjectNames = await readSubjectNames(this.prisma, orgId, rows);
    return rows.map((row) => ({
      ...toVM(
        row,
        billingCurrency,
        names.find((name) => name.id === row.tutorProfileId)?.name ?? null,
        subjectNames,
      ),
      subjects: subjects.get(row.tutorProfileId) ?? [],
    }));
  }

  /**
   * Approves a request, at the rates and currency staff settle on: the tutor is paid in
   * that currency from `effectiveMonth`, and their price table gets the rates. All or nothing.
   */
  async approve(
    authUserId: string,
    orgId: string,
    requestId: string,
    input: ApproveTutorPayRequestPayload,
    now = new Date(),
  ) {
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.close');
    if (input.hourlyRateMinor === undefined && !input.lines?.length)
      throw new BadRequestException('Enter an hourly rate');
    return this.applyApproval({
      orgId,
      requestId,
      actor: { kind: 'staff', accountId: actorId },
      currency: requireCurrency(input.currency),
      rates: input,
      effectiveMonth: input.effectiveMonth,
      reason: input.reason.trim(),
      now,
    });
  }

  private async applyApproval(input: {
    orgId: string;
    requestId: string;
    /** The tutor when the academy's range approves it without staff. */
    actor: { kind: 'staff' | 'tutor'; accountId: string };
    currency: string;
    /** What staff settled on; left out to approve exactly what was asked. */
    rates?: Pick<ApproveTutorPayRequestPayload, 'hourlyRateMinor' | 'lines'>;
    effectiveMonth: string;
    reason: string;
    now: Date;
  }) {
    const { orgId, requestId, actor, currency, reason, now } = input;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.effectiveMonth))
      throw new BadRequestException('Month must be YYYY-MM');
    const today = now.toISOString().slice(0, 10);
    const effectiveMonth = monthOf(`${input.effectiveMonth}-01`);
    if (effectiveMonth < monthOf(today))
      throw new BadRequestException('Pay starts this month or later');
    // Rates can't be back-dated: this month's start from today.
    const monthStart = effectiveMonth.toISOString().slice(0, 10);
    const ratesFrom = new Date(
      `${monthStart > today ? monthStart : today}T00:00:00.000Z`,
    );

    try {
      return await this.prisma.$transaction(async (tx) => {
        const request = await this.requirePending(tx, orgId, requestId);
        const tutorProfileId = request.tutorProfileId;
        const billingCurrency = await billingCurrencyOf(tx, orgId);
        const subjects = await readTeachingSubjects(tx, orgId, tutorProfileId, ratesFrom);
        if (!subjects.length)
          throw new BadRequestException(
            'The tutor has no subjects yet: add their subjects before approving their pay',
          );
        const ask: Ask = input.rates
          ? {
              hourlyRateMinor:
                input.rates.hourlyRateMinor === undefined
                  ? null
                  : requireHourly(input.rates.hourlyRateMinor),
              lines: requireLines(input.rates.lines, subjects),
            }
          : {
              hourlyRateMinor:
                request.hourlyRateMinor === null ? null : Number(request.hourlyRateMinor),
              lines: storedLines(request),
            };
        const rates = ratesBySubject(ask, subjects);

        const payCurrencyBefore = await payCurrencyFor(
          tx,
          orgId,
          tutorProfileId,
          effectiveMonth,
          billingCurrency,
        );
        const existingForMonth = await tx.tutorPayCurrency.findFirst({
          where: { orgId, tutorProfileId, effectiveMonth },
          select: { currency: true },
        });
        if (existingForMonth && existingForMonth.currency !== currency)
          throw new ConflictException(
            `The tutor is already set to be paid in ${existingForMonth.currency} from that month`,
          );
        if (payCurrencyBefore !== currency) {
          await assertPayCurrencyChangeAllowed(tx, {
            orgId,
            tutorProfileId,
            effectiveMonth,
            now,
          });
        }
        if (payCurrencyBefore !== currency && !existingForMonth)
          await tx.tutorPayCurrency.create({
            data: {
              orgId,
              tutorProfileId,
              currency,
              effectiveMonth,
              reason: `Pay request approved: ${reason}`,
              createdByAccountId: actor.accountId,
            },
          });

        // Checks each rate against its subject's range as well.
        await this.prices.writeRows(tx, {
          orgId,
          actorId: actor.accountId,
          actorKind: actor.kind,
          table: { tutorProfileId },
          payCurrency: currency,
          familyCurrency: billingCurrency,
          rows: rates.map(({ subjectId, gradeIds, hourlyRateMinor }) => ({
            subjectId,
            gradeIds,
            tutorPayMinor: hourlyRateMinor,
          })),
          effectiveFrom: ratesFrom,
          reason,
        });

        const decided = await tx.tutorPayRequest.update({
          where: { id: request.id },
          data: {
            status: 'approved',
            decidedByAccountId: actor.kind === 'staff' ? actor.accountId : null,
            decidedAt: now,
            decisionReason: reason,
            approvedCurrency: currency,
            approvedHourlyRateMinor:
              ask.hourlyRateMinor === null ? null : BigInt(ask.hourlyRateMinor),
            lines: ask.lines as unknown as Prisma.InputJsonValue,
            approvedEffectiveMonth: effectiveMonth,
          },
        });
        await recordBillingAudit(tx, {
          orgId,
          actorId: actor.accountId,
          actorKind: actor.kind,
          action: 'tutor_pay_request_approved',
          targetId: request.id,
          reason,
          requestSource: REQUEST_SOURCE,
          beforeValues: {
            currency: request.currency,
            hourlyRateMinor:
              request.hourlyRateMinor === null ? null : Number(request.hourlyRateMinor),
            lines: storedLines(request),
            payCurrency: payCurrencyBefore,
          },
          afterValues: {
            currency,
            hourlyRateMinor: ask.hourlyRateMinor,
            effectiveMonth: input.effectiveMonth,
            ratesFrom: ratesFrom.toISOString().slice(0, 10),
            rates,
          },
        });
        await notifyPayRequestDecided(tx, orgId, decided, 'approved');
        return {
          request: toVM(
            decided,
            billingCurrency,
            null,
            new Map(subjects.map(({ subjectId, subject }) => [subjectId, subject])),
          ),
          rates,
          // ADR-027: families pay the converted pay plus the margin, unless a family price applies.
          paidInOtherCurrency: currency !== billingCurrency,
        };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw new ConflictException('The tutor’s pay was just changed. Try again');
      throw error;
    }
  }

  async decline(
    authUserId: string,
    orgId: string,
    requestId: string,
    input: DeclineTutorPayRequestPayload,
    now = new Date(),
  ) {
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.close');
    const reason = input.reason.trim();
    return this.prisma.$transaction(async (tx) => {
      const request = await this.requirePending(tx, orgId, requestId);
      const decided = await tx.tutorPayRequest.update({
        where: { id: request.id },
        data: {
          status: 'declined',
          decidedByAccountId: actorId,
          decidedAt: now,
          decisionReason: reason,
        },
      });
      await recordBillingAudit(tx, {
        orgId,
        actorId,
        actorKind: 'staff',
        action: 'tutor_pay_request_declined',
        targetId: request.id,
        reason,
        requestSource: REQUEST_SOURCE,
        beforeValues: { status: 'pending' },
        afterValues: { status: 'declined' },
      });
      await notifyPayRequestDecided(tx, orgId, decided, 'declined');
      return toVM(
        decided,
        await billingCurrencyOf(tx, orgId),
        null,
        await readSubjectNames(tx, orgId, [decided]),
      );
    });
  }

  private async requirePending(
    tx: Prisma.TransactionClient,
    orgId: string,
    requestId: string,
  ) {
    // Locks the request so two staff can't decide it at once.
    const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
      select id from public.tutor_pay_requests
       where org_id = ${orgId}::uuid and id = ${requestId}::uuid
       for update
    `;
    if (!locked) throw new NotFoundException('Pay request not found');
    const request = await tx.tutorPayRequest.findUniqueOrThrow({
      where: { id: locked.id },
    });
    if (request.status !== 'pending')
      throw new ConflictException(`This pay request is already ${request.status}`);
    return request;
  }

  private async requireTutor(authUserId: string, orgId: string) {
    const tutors = await this.prisma.$queryRaw<
      Array<{ profileId: string; accountId: string }>
    >`
      select profile.id as "profileId", account.id as "accountId"
        from public.accounts account
        join public.profiles profile on profile.org_id = account.org_id and profile.account_id = account.id
        join public.educator_profiles tutor on tutor.org_id = profile.org_id and tutor.profile_id = profile.id
       where account.org_id = ${orgId}::uuid and account.auth_user_id = ${authUserId}::uuid
         and account.status = 'active' and account.deleted_at is null
         and profile.kind = 'educator' and profile.deleted_at is null and tutor.deleted_at is null
       limit 2
    `;
    const [tutor] = tutors;
    if (!tutor || tutors.length !== 1)
      throw new ForbiddenException('Tutor account required');
    return tutor;
  }
}
