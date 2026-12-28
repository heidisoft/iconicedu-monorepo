import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  familyPricingVersions,
  GRADE_LEVEL_ORDER,
  parseGradeLevel,
} from '@iconicedu/shared-types';
import type {
  GradeLevel,
  PriceTableClassVM,
  PriceTableRowVM,
  PriceTableSubjectVM,
  PriceTableVM,
  SavePriceTablePayload,
  SavePriceTableResultVM,
  SavePriceTableRowPayload,
  TutorRateVersionVM,
} from '@iconicedu/shared-types';
import { isCurrencyCode } from '@iconicedu/utils';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';
import { requireTutorAccount } from '@iconicedu/api/modules/booking/tutor-account';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { rateForBaseMinutes } from './base-rate';
import { hourlyPriceOf, perHour, readStudentMoney } from './classroom-money';
import { saveClassroomPrices } from './classroom-prices';
import {
  assertFamilyPricingCurrency,
  familyPricingFor,
  readFamilyCurrencySettings,
} from './family-currency';
import { requireBillingStaff } from './require-billing-staff';
import { seesFamilyPrices } from './staff-profile';
import { readTeachingSubjects } from './teaching-subjects';
import { monthOf, payCurrencyFor, readTutorPay } from './tutor-pay-fx';
import {
  assertTutorRateWithinBounds,
  CURRENT_TUTOR_SQL,
  rangePerHour,
  readTutorRateRange,
  TAUGHT_SUBJECT_SQL,
} from './tutor-rate-bounds';
import { parsePricingDate, readEffectiveLessonQuotes } from './tutoring-pricing-reader';

type Tx = Prisma.TransactionClient;
type Table = { tutorProfileId: string } | { subjectId: string };

const RATE_KINDS = { tutor: 'tutor_rate', subject: 'subject_rate' } as const;
const PRICE_KINDS = {
  tutor: 'tutor_subject_family_price',
  subject: 'subject_family_price',
} as const;
const MARGIN_KINDS = {
  tutor: 'tutor_subject_margin',
  subject: 'subject_margin',
} as const;

interface SubjectInfo {
  subjectId: string;
  subject: string;
  baseMinutes: number | null;
}

const gradeOrder = (gradeId: string | null) =>
  gradeId === null ? -1 : GRADE_LEVEL_ORDER.indexOf(gradeId as GradeLevel);

function requireDate(date: string) {
  try {
    return parsePricingDate(date);
  } catch {
    throw new BadRequestException('Invalid pricing effective date');
  }
}

/**
 * ADR-043 §1: the table of what a tutor is paid and what families pay, by subject and
 * grade, and the same table for a subject's defaults. One save writes every row with one
 * start date and reason; existing classes change only when staff choose them (§7).
 */
@Injectable()
export class PriceTableService {
  constructor(private readonly prisma: PrismaService) {}

  /** Billing staff: one tutor's table. Family prices only for staff who set them (ADR-040 §3). */
  async readForTutor(
    authUserId: string,
    orgId: string,
    tutorProfileId: string,
    query: { asOf: string; payCurrency?: string; familyCurrency?: string },
  ): Promise<PriceTableVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view', { tutorProfileId });
    await this.requireTutorProfile(this.prisma, orgId, tutorProfileId);
    return this.read(
      orgId,
      { tutorProfileId },
      {
        ...query,
        showsFamilyPrices: await seesFamilyPrices(this.prisma, authUserId, orgId),
      },
    );
  }

  /** A tutor's own table: what they are paid, never what families pay. */
  async readOwn(
    authUserId: string,
    orgId: string,
    query: { asOf: string; payCurrency?: string },
  ): Promise<PriceTableVM> {
    const { tutorProfileId } = await requireTutorAccount(this.prisma, authUserId, orgId);
    return this.read(orgId, { tutorProfileId }, { ...query, showsFamilyPrices: false });
  }

  /** Billing staff: a subject's defaults, by grade. */
  async readForSubject(
    authUserId: string,
    orgId: string,
    subjectId: string,
    query: { asOf: string; payCurrency?: string; familyCurrency?: string },
  ): Promise<PriceTableVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    return this.read(
      orgId,
      { subjectId },
      {
        ...query,
        showsFamilyPrices: await seesFamilyPrices(this.prisma, authUserId, orgId),
      },
    );
  }

  saveForTutor(
    authUserId: string,
    orgId: string,
    tutorProfileId: string,
    input: SavePriceTablePayload,
  ) {
    return this.save(authUserId, orgId, { tutorProfileId }, input);
  }

  saveForSubject(
    authUserId: string,
    orgId: string,
    subjectId: string,
    input: SavePriceTablePayload,
  ) {
    if (input.classroomIds?.length)
      throw new BadRequestException('A subject’s defaults don’t change existing classes');
    return this.save(authUserId, orgId, { subjectId }, input);
  }

  /** ADR-043 §7: the tutor's classes, with what each pays and earns now. */
  async listClasses(
    authUserId: string,
    orgId: string,
    tutorProfileId: string,
    asOf: string,
  ): Promise<PriceTableClassVM[]> {
    await requireBillingStaff(authUserId, orgId, 'billing.view', { tutorProfileId });
    return this.readClasses(
      orgId,
      tutorProfileId,
      asOf,
      await seesFamilyPrices(this.prisma, authUserId, orgId),
    );
  }

  /** A tutor's own classes, with what they earn in each. */
  async listOwnClasses(authUserId: string, orgId: string, asOf: string) {
    const tutor = await requireTutorAccount(this.prisma, authUserId, orgId);
    return this.readClasses(orgId, tutor.tutorProfileId, asOf, false);
  }

  private async readClasses(
    orgId: string,
    tutorProfileId: string,
    asOf: string,
    showsFamilyPrices: boolean,
  ): Promise<PriceTableClassVM[]> {
    const academyCurrency = await this.academyCurrency(orgId, requireDate(asOf));
    const now = new Date();
    const enrollments = await this.readClassEnrollments(orgId, tutorProfileId);
    const classes = new Map<string, PriceTableClassVM>();
    for (const row of enrollments) {
      const money = await readStudentMoney(this.prisma, {
        orgId,
        classroomId: row.classroomId,
        learnerProfileId: row.learnerProfileId,
        academyCurrency,
        tutorProfileId,
        subjectId: row.subjectId,
        baseMinutes: row.baseMinutes ?? 60,
        asOf,
        now,
      });
      const entry: PriceTableClassVM = classes.get(row.classroomId) ?? {
        classroomId: row.classroomId,
        classroom: row.title,
        subjectId: row.subjectId,
        gradeIds: [],
        tutorHourlyMinor: 0,
        ...(showsFamilyPrices ? { families: [] } : {}),
      };
      classes.set(row.classroomId, entry);
      entry.gradeIds.push(parseGradeLevel(money.gradeId) ?? money.gradeId);
      const hour = money.hourlyPrice;
      entry.tutorHourlyMinor =
        hour && entry.tutorHourlyMinor !== null
          ? entry.tutorHourlyMinor + (hour.tutorPayLocalMinor ?? hour.tutorPayMinor)
          : null;
      if (!showsFamilyPrices) continue;
      if (hour) {
        const paying = entry.families!.find(
          (family) => family.currency === money.billingCurrency,
        );
        if (paying) {
          paying.hourlyMinor += hour.familyMinor;
          paying.count += 1;
        } else
          entry.families!.push({
            currency: money.billingCurrency,
            hourlyMinor: hour.familyMinor,
            count: 1,
          });
      }
      // Families billed in different currencies don't add up without converting.
      const margin = entry.margin;
      if (
        !hour ||
        margin === null ||
        (margin && margin.currency !== money.billingCurrency)
      )
        entry.margin = null;
      else
        entry.margin = {
          currency: money.billingCurrency,
          amountMinor: (margin?.amountMinor ?? 0) + hour.marginMinor,
          exchangeRate: hour.rate ?? null,
        };
    }
    return [...classes.values()];
  }

  /**
   * Writes a tutor's or subject's rows inside the caller's transaction, once the caller
   * has checked who is asking. Also used when staff approve a tutor's pay request.
   */
  async writeRows(
    tx: Tx,
    input: {
      orgId: string;
      actorId: string;
      /** A tutor when their own rate needed no approval (ADR-043 §2). */
      actorKind?: 'staff' | 'tutor';
      table: Table;
      payCurrency: string;
      familyCurrency: string;
      rows: readonly SavePriceTableRowPayload[];
      effectiveFrom: Date;
      reason: string;
    },
  ): Promise<number> {
    const { orgId, actorId, table, payCurrency, familyCurrency, effectiveFrom } = input;
    const scope = 'tutorProfileId' in table ? 'tutor' : 'subject';
    const tutorProfileId = 'tutorProfileId' in table ? table.tutorProfileId : null;
    const subjects = new Map(
      (await this.subjectsOf(tx, orgId, table, effectiveFrom)).map((subject) => [
        subject.subjectId,
        subject,
      ]),
    );
    const seen = new Set<string>();
    const now = new Date();
    let saved = 0;
    for (const row of input.rows) {
      const subject = subjects.get(row.subjectId);
      if (!subject)
        throw new BadRequestException(
          scope === 'tutor'
            ? 'That is not a subject this tutor teaches'
            : 'Active subject required',
        );
      if (row.gradeIds && !row.gradeIds.length)
        throw new BadRequestException('Choose at least one grade, or all grades');
      const gradeIds: Array<string | null> = row.gradeIds ?? [null];
      for (const gradeId of gradeIds) {
        const key = `${row.subjectId}|${gradeId ?? ''}`;
        if (seen.has(key))
          throw new BadRequestException(
            `${subject.subject} has two prices for the same grade`,
          );
        seen.add(key);
      }
      const baseMinutes = subject.baseMinutes ?? 60;
      const everyGrade = row.gradeIds === null;
      const amounts: Array<{ kind: string; amount: number; marginUnit: string | null }> =
        [];
      if (row.tutorPayMinor !== undefined) {
        if (!row.tutorPayMinor && everyGrade && scope === 'subject')
          throw new BadRequestException(
            'A subject keeps its rate for all grades. Enter the new rate instead',
          );
        const amount = row.tutorPayMinor
          ? rateForBaseMinutes(row.tutorPayMinor, baseMinutes)
          : 0;
        if (amount && scope === 'tutor')
          await assertTutorRateWithinBounds(tx.tutoringRateBound, {
            orgId,
            subjectId: row.subjectId,
            currency: payCurrency,
            effectiveFrom,
            amount,
            baseMinutes,
          });
        amounts.push({ kind: RATE_KINDS[scope], amount, marginUnit: null });
      }
      if (row.familyPricing) {
        const { method, amount } = row.familyPricing;
        if (method === 'none' && everyGrade && scope === 'subject')
          throw new BadRequestException(
            'A subject keeps its family price for all grades. Enter the new one instead',
          );
        if (method === 'fixed_rate' && !amount)
          throw new BadRequestException('Enter what families pay per hour');
        amounts.push(
          method === 'fixed_rate' || method === 'none'
            ? {
                kind: PRICE_KINDS[scope],
                amount: method === 'none' ? 0 : amount,
                marginUnit: null,
              }
            : {
                kind: MARGIN_KINDS[scope],
                amount,
                marginUnit: method === 'plus_percent' ? 'percentage' : 'fixed',
              },
        );
      }
      for (const { kind, amount, marginUnit } of amounts) {
        const pays = kind === RATE_KINDS[scope];
        const currency = pays ? payCurrency : familyCurrency;
        const ids: string[] = [];
        for (const gradeId of gradeIds) {
          const { id } = await tx.tutoringPricingSetting.create({
            data: {
              orgId,
              kind,
              tutorProfileId,
              subjectId: row.subjectId,
              gradeId,
              currency,
              amount,
              marginUnit,
              effectiveFrom,
              createdAt: now,
              // A rate staff set needs no approval.
              approvedAt: kind === 'tutor_rate' ? now : null,
            },
            select: { id: true },
          });
          ids.push(id);
        }
        saved += ids.length;
        // One entry for the range, however many grades it covers.
        await recordBillingAudit(tx, {
          orgId,
          actorId,
          actorKind: input.actorKind ?? 'staff',
          action: 'price_table_saved',
          targetId: ids[0]!,
          reason: input.reason,
          requestSource: 'billing-api',
          beforeValues: {},
          afterValues: {
            kind,
            tutorProfileId,
            subjectId: row.subjectId,
            gradeIds: row.gradeIds,
            settingIds: ids,
            currency,
            amount,
            ...(marginUnit ? { marginUnit } : {}),
            effectiveFrom: effectiveFrom.toISOString().slice(0, 10),
          },
        });
      }
    }
    return saved;
  }

  private async save(
    authUserId: string,
    orgId: string,
    table: Table,
    input: SavePriceTablePayload,
  ): Promise<SavePriceTableResultVM> {
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.settings');
    const effectiveFrom = requireDate(input.effectiveFrom);
    const reason = input.reason.trim();
    const rows = input.rows.filter(
      (row) => row.tutorPayMinor !== undefined || row.familyPricing,
    );
    if (!rows.length) throw new BadRequestException('Change at least one price first');
    if (!isCurrencyCode(input.payCurrency))
      throw new BadRequestException('Unknown currency');
    if (rows.some((row) => row.familyPricing)) {
      // Whoever can't see family prices can't set them either (ADR-040 §3).
      if (!(await seesFamilyPrices(this.prisma, authUserId, orgId)))
        throw new BadRequestException('Only staff can set what families pay');
      await assertFamilyPricingCurrency(
        this.prisma,
        orgId,
        input.familyCurrency,
        new Date(),
      );
    }
    return this.prisma.$transaction(
      async (tx) => {
        if ('tutorProfileId' in table)
          await this.requireTutorProfile(tx, orgId, table.tutorProfileId);
        const saved = await this.writeRows(tx, {
          orgId,
          actorId,
          table,
          payCurrency: input.payCurrency,
          familyCurrency: input.familyCurrency,
          rows,
          effectiveFrom,
          reason,
        });
        return {
          saved,
          classes:
            'tutorProfileId' in table && input.classroomIds?.length
              ? await this.saveClasses(tx, {
                  orgId,
                  actorId,
                  tutorProfileId: table.tutorProfileId,
                  classroomIds: input.classroomIds,
                  table: { ...input, rows, reason },
                })
              : [],
        };
      },
      { timeout: 120_000, maxWait: 10_000 },
    );
  }

  /** ADR-043 §7: gives the chosen classes the new amounts, as prices of their own. */
  private async saveClasses(
    tx: Tx,
    input: {
      orgId: string;
      actorId: string;
      tutorProfileId: string;
      classroomIds: string[];
      table: SavePriceTablePayload;
    },
  ): Promise<SavePriceTableResultVM['classes']> {
    const { orgId, actorId, table } = input;
    const enrollments = await this.readClassEnrollments(orgId, input.tutorProfileId, tx);
    const classes: SavePriceTableResultVM['classes'] = [];
    for (const classroomId of new Set(input.classroomIds)) {
      const students = enrollments.filter((row) => row.classroomId === classroomId);
      if (!students.length)
        throw new BadRequestException('Choose classes this tutor teaches now');
      const rows = new Set(students.map((student) => rowFor(table.rows, student)));
      const [row] = rows;
      if (rows.size !== 1 || !row)
        throw new BadRequestException(
          'A class whose students have different prices is changed on its own page',
        );
      const family = row.familyPricing;
      const tutorPay = row.tutorPayMinor;
      const familyPrices =
        family?.method === 'fixed_rate' &&
        students.some((student) => student.currency === table.familyCurrency)
          ? [{ currency: table.familyCurrency, amountMinor: family.amount }]
          : [];
      if (tutorPay === undefined && !familyPrices.length) continue;
      const result = await saveClassroomPrices(tx, {
        orgId,
        actorId,
        classroomId,
        ...(tutorPay === undefined
          ? {}
          : { tutorPay: { currency: table.payCurrency, amountMinor: tutorPay } }),
        ...(familyPrices.length ? { familyPrices } : {}),
        effectiveFrom: table.effectiveFrom,
        reason: table.reason,
      });
      classes.push({
        classroomId,
        effectiveFrom: result.effectiveFrom ?? table.effectiveFrom,
      });
    }
    return classes;
  }

  private async read(
    orgId: string,
    table: Table,
    query: {
      asOf: string;
      payCurrency?: string;
      familyCurrency?: string;
      showsFamilyPrices: boolean;
    },
  ): Promise<PriceTableVM> {
    const { asOf, showsFamilyPrices } = query;
    const date = requireDate(asOf);
    const now = new Date();
    const scope = 'tutorProfileId' in table ? 'tutor' : 'subject';
    const tutorProfileId = 'tutorProfileId' in table ? table.tutorProfileId : null;
    const academyCurrency = await this.academyCurrency(orgId, date);
    const familyCurrencies = [
      ...(await readFamilyCurrencySettings(this.prisma, orgId, academyCurrency)).values(),
    ]
      .filter((setting) => setting.enabled)
      .map((setting) => setting.currency);
    const familyCurrency =
      query.familyCurrency && familyCurrencies.includes(query.familyCurrency)
        ? query.familyCurrency
        : academyCurrency;
    const paidIn = tutorProfileId
      ? await payCurrencyFor(
          this.prisma,
          orgId,
          tutorProfileId,
          monthOf(asOf),
          academyCurrency,
        )
      : academyCurrency;
    const payCurrency = query.payCurrency ?? paidIn;
    const subjects = await this.subjectsOf(this.prisma, orgId, table, date);
    const settings = await this.prisma.tutoringPricingSetting.findMany({
      where: {
        orgId,
        subjectId: { in: subjects.map((subject) => subject.subjectId) },
        tutorProfileId,
        createdAt: { lte: now },
        OR: [
          {
            kind: RATE_KINDS[scope],
            currency: payCurrency,
            ...(scope === 'tutor' ? { approvedAt: { lte: now } } : {}),
          },
          {
            kind: { in: [PRICE_KINDS[scope], MARGIN_KINDS[scope]] },
            currency: familyCurrency,
          },
        ],
      },
      orderBy: [{ effectiveFrom: 'asc' }, { createdAt: 'asc' }],
      select: {
        kind: true,
        subjectId: true,
        gradeId: true,
        amount: true,
        marginUnit: true,
        effectiveFrom: true,
      },
    });
    const familyPricing = await familyPricingFor(this.prisma, {
      orgId,
      currency: familyCurrency,
      academyCurrency,
      lessonDates: [asOf],
      now,
    });
    const pay = tutorProfileId
      ? await readTutorPay(this.prisma, {
          orgId,
          tutorProfileId,
          billingCurrency: familyCurrency,
          academyCurrency,
          lessonDates: [asOf],
          now,
        })
      : undefined;

    const readSubject = async (subject: SubjectInfo): Promise<PriceTableSubjectVM> => {
      const baseMinutes = subject.baseMinutes ?? 60;
      const own = settings.filter((row) => row.subjectId === subject.subjectId);
      const readRow = async (gradeId: string | null): Promise<PriceTableRowVM> => {
        const inRow = own
          .filter((row) => row.gradeId === gradeId)
          .map((row) => ({
            ...row,
            effectiveFrom: row.effectiveFrom.toISOString().slice(0, 10),
          }));
        const rates = inRow
          .filter((row) => row.kind === RATE_KINDS[scope])
          .map((row) => ({
            amountMinor: perHour(row.amount, baseMinutes),
            effectiveFrom: row.effectiveFrom,
          }));
        const quotes = await readEffectiveLessonQuotes(
          this.prisma.tutoringPricingSetting,
          {
            orgId,
            ...familyPricing,
            subjectId: subject.subjectId,
            gradeId,
            ...(tutorProfileId ? { qualifiedTutorProfileId: tutorProfileId } : {}),
            quotedAt: now,
            baseMinutes,
            lessonMinutes: 60,
            pay,
          },
          [asOf],
        );
        const hour = hourlyPriceOf(quotes.get(asOf));
        const current = rates.filter((row) => row.effectiveFrom <= asOf).at(-1);
        // Rates prepared in another currency don't apply yet: only what is saved shows.
        const prepared = payCurrency !== paidIn;
        return {
          gradeId,
          tutorPay: {
            current: current?.amountMinor ? current : null,
            upcoming: nextVersion(rates, asOf),
          },
          tutorHourly: prepared
            ? null
            : hour
              ? {
                  amountMinor: hour.tutorPayLocalMinor ?? hour.tutorPayMinor,
                  source: hour.paySource ?? 'subject',
                }
              : current?.amountMinor
                ? { amountMinor: current.amountMinor, source: scope }
                : null,
          ...(showsFamilyPrices
            ? {
                familyPricing: familyPricingVersions(
                  inRow.filter((row) => row.kind !== RATE_KINDS[scope]),
                  asOf,
                ),
                hourlyPrice: prepared ? null : hour,
              }
            : {}),
        };
      };
      const gradeIds = [...new Set(own.map((row) => row.gradeId))]
        .filter((gradeId) => gradeId !== null)
        .sort((a, b) => gradeOrder(a) - gradeOrder(b));
      const [everyGrade, ...graded] = await Promise.all([
        readRow(null),
        ...gradeIds.map(readRow),
      ]);
      const range = await readTutorRateRange(this.prisma.tutoringRateBound, {
        orgId,
        subjectId: subject.subjectId,
        currency: payCurrency,
        effectiveFrom: date,
      });
      return {
        subjectId: subject.subjectId,
        subject: subject.subject,
        range: range && rangePerHour(range, baseMinutes),
        rows: [
          everyGrade!,
          // A cleared grade has no price of its own any more.
          ...graded.filter(
            (row) =>
              row.tutorPay.current ||
              row.tutorPay.upcoming ||
              row.familyPricing?.current ||
              row.familyPricing?.upcoming,
          ),
        ],
      };
    };
    return {
      asOf,
      payCurrency,
      academyCurrency,
      familyCurrency,
      familyCurrencies,
      showsFamilyPrices,
      gradeIds: tutorProfileId ? await this.gradesOf(orgId, tutorProfileId) : [],
      subjects: await Promise.all(subjects.map(readSubject)),
    };
  }

  private async subjectsOf(
    db: Tx | PrismaService,
    orgId: string,
    table: Table,
    date: Date,
  ): Promise<SubjectInfo[]> {
    if ('tutorProfileId' in table)
      return readTeachingSubjects(db, orgId, table.tutorProfileId, date);
    const subject = await db.$queryRaw<SubjectInfo[]>`
      select subject.id as "subjectId", subject.subject,
             (select offering.base_minutes from public.tutoring_class_offerings offering
               where offering.org_id = subject.org_id
                 and (offering.subject_id = subject.id or offering.subject_id is null)
                 and offering.effective_from <= ${date}::date
               order by offering.subject_id nulls last, offering.effective_from desc
               limit 1) as "baseMinutes"
        from public.org_subject_catalog subject
       where subject.org_id = ${orgId}::uuid and subject.id = ${table.subjectId}::uuid
         and subject.is_active and subject.deleted_at is null
    `;
    if (!subject.length) throw new NotFoundException('Subject not found');
    return subject;
  }

  private async gradesOf(orgId: string, tutorProfileId: string) {
    const rows = await this.prisma.$queryRaw<Array<{ gradeId: string }>>`
      select distinct grade_id as "gradeId" from public.educator_profile_grade_levels
       where org_id = ${orgId}::uuid and profile_id = ${tutorProfileId}::uuid
         and deleted_at is null
    `;
    return [...new Set(rows.flatMap((row) => parseGradeLevel(row.gradeId) ?? []))].sort(
      (a, b) => gradeOrder(a) - gradeOrder(b),
    );
  }

  /** The bookings this tutor teaches now, with the subject and grade each is priced for. */
  private readClassEnrollments(
    orgId: string,
    tutorProfileId: string,
    db: Tx | PrismaService = this.prisma,
  ) {
    return db.$queryRaw<
      Array<{
        classroomId: string;
        title: string | null;
        learnerProfileId: string;
        subjectId: string;
        gradeId: string | null;
        currency: string;
        baseMinutes: number | null;
      }>
    >`
      select space.id as "classroomId", space.title,
             enrollment.learner_profile_id as "learnerProfileId",
             ${TAUGHT_SUBJECT_SQL} as "subjectId",
             coalesce((
               select change.grade_id from public.tutoring_enrollment_changes change
                where change.org_id = enrollment.org_id
                  and change.enrollment_id = enrollment.id and change.kind = 'grade'
                  and change.effective_from <= current_date
                order by change.effective_from desc, change.created_at desc limit 1
             ), enrollment.grade_id) as "gradeId",
             enrollment.billing_currency as currency,
             (enrollment.policy_snapshot ->> 'baseMinutes')::int as "baseMinutes"
        from public.tutoring_enrollments enrollment
        join public.learning_spaces space
          on space.org_id = enrollment.org_id and space.id = enrollment.classroom_id
         and space.status = 'active' and space.deleted_at is null
         and space.archived_at is null
       where enrollment.org_id = ${orgId}::uuid
         and enrollment.status in ('active', 'paused')
         and ${CURRENT_TUTOR_SQL} = ${tutorProfileId}::uuid
       order by space.title, space.id, enrollment.created_at, enrollment.id
    `;
  }

  private async academyCurrency(orgId: string, date: Date) {
    const setting = await this.prisma.orgBillingSetting.findFirst({
      where: { orgId, effectiveFrom: { lte: date } },
      orderBy: { effectiveFrom: 'desc' },
      select: { currency: true },
    });
    if (!setting)
      throw new BadRequestException('Billing is not set up for this organization yet');
    return setting.currency;
  }

  private async requireTutorProfile(
    db: Tx | PrismaService,
    orgId: string,
    tutorProfileId: string,
  ) {
    const [tutor] = await db.$queryRaw<Array<{ id: string }>>`
      select profile_id as id from public.educator_profiles
       where org_id = ${orgId}::uuid and profile_id = ${tutorProfileId}::uuid
         and deleted_at is null
    `;
    if (!tutor) throw new NotFoundException('Tutor not found');
  }
}

/** The next saved rate; the last saved wins its date. */
function nextVersion(rates: readonly TutorRateVersionVM[], asOf: string) {
  const next = rates.find((rate) => rate.effectiveFrom > asOf)?.effectiveFrom;
  return next
    ? (rates.filter((rate) => rate.effectiveFrom === next).at(-1) ?? null)
    : null;
}

/** The changed row that prices a student: their grade's, else the one for every grade. */
function rowFor(
  rows: readonly SavePriceTableRowPayload[],
  student: { subjectId: string; gradeId: string | null },
) {
  const gradeId = parseGradeLevel(student.gradeId) ?? student.gradeId;
  const forSubject = rows.filter((row) => row.subjectId === student.subjectId);
  return (
    forSubject.find((row) => gradeId !== null && row.gradeIds?.includes(gradeId)) ??
    forSubject.find((row) => row.gradeIds === null)
  );
}
