'use client';

import { useId, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { CalendarClock, Pencil, Plus } from 'lucide-react';
import {
  describeFamilyPricingRule,
  describeGrades,
  FAMILY_PRICING_METHODS,
  familyPricingMethodLabel,
  GRADE_LEVEL_ORDER,
  GRADE_RANGE_PRESETS,
  gradesBetween,
  priceTableRanges,
} from '@iconicedu/shared-types';
import type {
  FamilyPricingMethod,
  PriceTableClassVM,
  PriceTableRowVM,
  PriceTableSubjectVM,
  PriceTableVM,
  SavePriceTablePayload,
  SavePriceTableResultVM,
} from '@iconicedu/shared-types';
import { Badge, Button, Input } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  AdminField,
  AdminFormStatus,
  AdminNativeCheckbox,
  AdminNativeSelect,
} from '@iconicedu/web/components/admin/admin-form';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import { amountValue } from './amounts';
import { PAY_SOURCE_LABEL, PRICE_SOURCE_LABEL } from './class-prices';
import {
  affectedClasses,
  changeOf,
  draftOf,
  hourOf,
  newDraft,
  ownRule,
  type DraftRow,
} from './price-table-draft';

const today = () => new Date().toISOString().slice(0, 10);

/** The sentence after a save: when it starts, and for which classes. */
export function priceTableSavedMessage(from: string, result: SavePriceTableResultVM) {
  const { classes } = result;
  const start = `Saved. New bookings use these prices from ${from}.`;
  if (!classes.length) return start;
  const later = classes.filter((entry) => entry.effectiveFrom > from);
  return `${start} ${classes.length === 1 ? '1 class changes' : `${classes.length} classes change`} too${
    later.length
      ? `; ${later.length === classes.length ? '' : `${later.length} of them `}from ${later
          .map((entry) => entry.effectiveFrom)
          .sort()
          .pop()}, after the family's notice`
      : ''
  }.`;
}

function Upcoming({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <CalendarClock className="size-3.5" aria-hidden />
      {children}
    </p>
  );
}

function Amount({
  label,
  value,
  note,
  children,
}: {
  label: string;
  value: string;
  note?: string | null;
  children?: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-0.5" role="group" aria-label={label}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="font-medium tabular-nums">{value}</p>
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
      {children}
    </div>
  );
}

function SavedRow({
  gradeIds,
  row,
  table,
  asking,
}: {
  gradeIds: string[] | null;
  row: PriceTableRowVM;
  table: PriceTableVM;
  asking: boolean;
}) {
  const pay = (minor: number) => formatMinor(minor, table.payCurrency);
  const family = (minor: number) => formatMinor(minor, table.familyCurrency);
  const rule = ownRule(row);
  const next = row.familyPricing?.upcoming;
  const hour = row.hourlyPrice;
  const payUpcoming = row.tutorPay.upcoming;
  const payNow = row.tutorPay.current?.amountMinor ?? row.tutorHourly?.amountMinor;
  return (
    <li className="grid gap-3 px-4 py-3 sm:grid-cols-4 sm:px-5">
      <p className="self-center text-sm font-medium">{describeGrades(gradeIds)}</p>
      <Amount
        label={asking ? 'You’re paid' : 'Tutor is paid'}
        value={payNow === undefined ? 'Not set' : pay(payNow)}
        note={
          !row.tutorPay.current && row.tutorHourly
            ? PAY_SOURCE_LABEL[row.tutorHourly.source]
            : null
        }
      >
        {payUpcoming ? (
          <Upcoming>
            {payUpcoming.amountMinor
              ? `${pay(payUpcoming.amountMinor)} from ${payUpcoming.effectiveFrom}`
              : `Ends ${payUpcoming.effectiveFrom}`}
          </Upcoming>
        ) : null}
      </Amount>
      {table.showsFamilyPrices ? (
        <>
          <Amount
            label="Family pays"
            value={
              hour
                ? family(hour.familyMinor)
                : rule
                  ? describeFamilyPricingRule(rule, table.familyCurrency, family)
                  : 'Not priced yet'
            }
            note={
              rule
                ? hour && rule.method !== 'fixed_rate'
                  ? describeFamilyPricingRule(rule, table.familyCurrency, family)
                  : null
                : hour
                  ? PRICE_SOURCE_LABEL[hour.source]
                  : null
            }
          >
            {next ? (
              <Upcoming>
                {next.method === 'none'
                  ? `Ends ${next.effectiveFrom}`
                  : `${describeFamilyPricingRule(next, table.familyCurrency, family)} from ${next.effectiveFrom}`}
              </Upcoming>
            ) : null}
          </Amount>
          <Amount
            label="Academy keeps"
            value={hour ? family(hour.marginMinor) : '—'}
            note={hour && hour.marginMinor < 0 ? 'Loses money on each hour' : null}
          />
        </>
      ) : null}
    </li>
  );
}

function EditRow({
  id,
  row,
  subject,
  table,
  removable,
  asking,
  onChange,
  onRemove,
}: {
  id: string;
  row: DraftRow;
  subject: PriceTableSubjectVM;
  table: PriceTableVM;
  removable: boolean;
  asking: boolean;
  onChange: (change: Partial<DraftRow>) => void;
  onRemove: () => void;
}) {
  const fallback = subject.rows[0]!;
  const usual = row.saved ?? fallback;
  const family = (minor: number) => formatMinor(minor, table.familyCurrency);
  const hour = table.showsFamilyPrices ? hourOf(row, table, fallback) : null;
  const grades = describeGrades(row.gradeIds);
  const chooseGrades = (from: string, to: string) =>
    onChange({ from, to, gradeIds: gradesBetween(from, to) });
  if (row.removed)
    return (
      <li className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm sm:px-5">
        <span className="text-muted-foreground">
          {grades}: this price ends, so the usual one applies.
        </span>
        <Button type="button" size="sm" variant="ghost" onClick={onRemove}>
          Keep it
        </Button>
      </li>
    );
  return (
    <li
      role="group"
      aria-label={`${subject.subject}, ${row.saved ? grades : 'new grades'}`}
      className="space-y-3 px-4 py-4 sm:px-5"
    >
      {row.saved ? (
        <p className="text-sm font-medium">{grades}</p>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            {GRADE_RANGE_PRESETS.map((preset) => (
              <Button
                key={preset.label}
                type="button"
                size="sm"
                variant={
                  preset.from === row.from && preset.to === row.to
                    ? 'secondary'
                    : 'outline'
                }
                aria-pressed={preset.from === row.from && preset.to === row.to}
                onClick={() => chooseGrades(preset.from, preset.to)}
              >
                {preset.label}
              </Button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {(['from', 'to'] as const).map((end) => (
              <AdminField
                key={end}
                id={`${id}-${end}`}
                label={end === 'from' ? 'From grade' : 'To grade'}
              >
                <AdminNativeSelect
                  id={`${id}-${end}`}
                  value={row[end]}
                  onChange={(event) =>
                    chooseGrades(
                      end === 'from' ? event.target.value : row.from,
                      end === 'to' ? event.target.value : row.to,
                    )
                  }
                >
                  {GRADE_LEVEL_ORDER.map((grade) => (
                    <option key={grade} value={grade}>
                      {describeGrades([grade])}
                    </option>
                  ))}
                </AdminNativeSelect>
              </AdminField>
            ))}
          </div>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <AdminField
          id={`${id}-pay`}
          label={`${asking ? 'Your rate' : 'Tutor is paid'} (${table.payCurrency})`}
        >
          <Input
            id={`${id}-pay`}
            inputMode="decimal"
            value={row.pay}
            placeholder={amountValue(usual.tutorHourly?.amountMinor, table.payCurrency)}
            onChange={(event) => onChange({ pay: event.target.value })}
          />
        </AdminField>
        {table.showsFamilyPrices ? (
          <>
            <AdminField
              id={`${id}-amount`}
              label={
                row.method === 'fixed_rate'
                  ? `Family pays (${table.familyCurrency})`
                  : row.method === 'plus_percent'
                    ? 'Tutor’s rate plus (%)'
                    : `Tutor’s rate plus (${table.familyCurrency}, per lesson)`
              }
            >
              <Input
                id={`${id}-amount`}
                inputMode="decimal"
                value={row.amount}
                placeholder={
                  row.method === 'fixed_rate' && !ownRule(row.saved)
                    ? amountValue(usual.hourlyPrice?.familyMinor, table.familyCurrency)
                    : undefined
                }
                onChange={(event) => onChange({ amount: event.target.value })}
              />
            </AdminField>
            <AdminField id={`${id}-method`} label="Priced as">
              <AdminNativeSelect
                id={`${id}-method`}
                value={row.method}
                onChange={(event) =>
                  onChange({
                    method: event.target.value as FamilyPricingMethod,
                    amount: '',
                  })
                }
              >
                {FAMILY_PRICING_METHODS.map((method) => (
                  <option key={method} value={method}>
                    {familyPricingMethodLabel(method, table.familyCurrency)}
                  </option>
                ))}
              </AdminNativeSelect>
            </AdminField>
          </>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {hour ? (
          <p
            aria-live="polite"
            className={cn(
              'text-sm',
              hour.marginMinor < 0 ? 'text-warning' : 'text-muted-foreground',
            )}
          >
            {`Family pays ${family(hour.familyMinor)}, tutor gets ${
              table.payCurrency === table.familyCurrency ? '' : 'about '
            }${family(hour.tutorMinor)}, academy ${
              hour.marginMinor < 0
                ? `loses ${family(-hour.marginMinor)}`
                : `keeps ${family(hour.marginMinor)}`
            }.`}
          </p>
        ) : (
          <span />
        )}
        {removable ? (
          <Button type="button" size="sm" variant="ghost" onClick={onRemove}>
            Remove
          </Button>
        ) : null}
      </div>
    </li>
  );
}

/**
 * ADR-043 §1: what a tutor is paid and what families pay, by subject and grade, in one
 * table that saves in one go. A subject's defaults use the same table.
 */
export function PriceTable({
  table,
  payCurrencies = [],
  canEdit,
  busy,
  onCurrency,
  onSave,
  loadClasses,
  classHref,
  asking = false,
}: {
  table: PriceTableVM;
  /** Currencies the tutor side can be shown in; a picker appears when there are several. */
  payCurrencies?: string[];
  canEdit: boolean;
  busy: boolean;
  onCurrency: (change: { payCurrency?: string; familyCurrency?: string }) => void;
  /** Resolves true once saved. */
  onSave: (input: SavePriceTablePayload) => Promise<boolean>;
  /** A tutor's classes, so staff can choose which also change (ADR-043 §7). */
  loadClasses?: () => Promise<PriceTableClassVM[] | undefined>;
  classHref?: (classroomId: string) => string;
  /** The tutor's own table: they ask the academy for rates rather than set them (§2). */
  asking?: boolean;
}) {
  const id = useId();
  const [rows, setRows] = useState<DraftRow[] | null>(null);
  const [classes, setClasses] = useState<PriceTableClassVM[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [reach, setReach] = useState<'new' | 'classes'>('new');
  const [added, setAdded] = useState(0);
  const [error, setError] = useState('');

  const money = (minor: number) => formatMinor(minor, table.payCurrency);
  const results = useMemo(
    () => (rows ?? []).map((row) => changeOf(row, table)),
    [rows, table],
  );
  const changes = results.flatMap(({ change }) => (change ? [change] : []));
  const affected = affectedClasses(classes, changes, table);
  const picked = affected.filter(
    ({ room, mixed }) => !mixed && chosen.includes(room.classroomId),
  );

  const close = () => {
    setRows(null);
    setChosen([]);
    setReach('new');
    setError('');
  };
  const open = async () => {
    setRows(
      table.subjects.flatMap((subject) =>
        priceTableRanges(subject.rows).map((range) =>
          draftOf(subject.subjectId, range, table),
        ),
      ),
    );
    if (loadClasses) setClasses((await loadClasses()) ?? []);
  };
  const change = (key: string, next: Partial<DraftRow>) =>
    setRows(
      (current) =>
        current?.map((row) => (row.key === key ? { ...row, ...next } : row)) ?? null,
    );
  const add = (subjectId: string) => {
    // Starts on the first range nothing covers yet, so one tap is often enough.
    const taken = new Set(
      rows?.flatMap((row) => (row.subjectId === subjectId ? (row.gradeIds ?? []) : [])),
    );
    const preset =
      GRADE_RANGE_PRESETS.find((option) =>
        gradesBetween(option.from, option.to).every((grade) => !taken.has(grade)),
      ) ?? GRADE_RANGE_PRESETS[0];
    setAdded(added + 1);
    setRows([
      ...(rows ?? []),
      newDraft(subjectId, `new-${added}`, preset.from, preset.to),
    ]);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const wrong = results.find((result) => result.error)?.error;
    if (wrong || !changes.length) {
      setError(wrong ?? 'Change at least one price first.');
      return;
    }
    const outside = changes.flatMap(({ subjectId, tutorPayMinor }) => {
      const subject = table.subjects.find((entry) => entry.subjectId === subjectId);
      const range = subject?.range;
      return range &&
        tutorPayMinor &&
        (tutorPayMinor < range.minimumMinor || tutorPayMinor > range.maximumMinor)
        ? [
            `${subject.subject} pays ${money(range.minimumMinor)} to ${money(range.maximumMinor)} an hour. Enter a rate in that range.`,
          ]
        : [];
    })[0];
    if (outside || (asking && changes.some((row) => !row.tutorPayMinor))) {
      setError(outside ?? 'Enter the rate you’d like for each row you change.');
      return;
    }
    const seen = new Set<string>();
    for (const row of changes)
      for (const grade of row.gradeIds ?? ['']) {
        const key = `${row.subjectId}|${grade}`;
        if (seen.has(key)) {
          setError('Two rows you changed cover the same grade. Change one of them.');
          return;
        }
        seen.add(key);
      }
    setError('');
    const saved = await onSave({
      payCurrency: table.payCurrency,
      familyCurrency: table.familyCurrency,
      rows: changes,
      ...(reach === 'classes' && picked.length
        ? { classroomIds: picked.map(({ room }) => room.classroomId) }
        : {}),
      effectiveFrom: String(data.get('effectiveFrom') ?? ''),
      reason: String(data.get('reason') ?? '').trim(),
    });
    if (saved) close();
  };

  const picker = (
    which: 'payCurrency' | 'familyCurrency',
    label: string,
    options: string[],
  ) =>
    options.length > 1 ? (
      <AdminField id={`${id}-${which}`} label={label}>
        <AdminNativeSelect
          id={`${id}-${which}`}
          value={table[which]}
          disabled={busy || rows !== null}
          onChange={(event) => onCurrency({ [which]: event.target.value })}
        >
          {options.map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </AdminNativeSelect>
      </AdminField>
    ) : null;

  const list = table.subjects.map((subject) => {
    const drafts = rows?.filter((row) => row.subjectId === subject.subjectId);
    return (
      <section
        key={subject.subjectId}
        aria-label={subject.subject}
        className="overflow-hidden rounded-xl border border-border/60 bg-card"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/40 px-4 py-2.5 sm:px-5">
          <h4 className="text-sm font-semibold">{subject.subject}</h4>
          <p className="text-xs text-muted-foreground">
            {subject.range
              ? `Tutor range: ${money(subject.range.minimumMinor)} to ${money(subject.range.maximumMinor)} an hour`
              : `No tutor range in ${table.payCurrency}`}
          </p>
        </div>
        <ul className="divide-y divide-border/60">
          {drafts
            ? drafts.map((row, index) => (
                <EditRow
                  key={row.key}
                  id={`${id}-${subject.subjectId}-${index}`}
                  row={row}
                  subject={subject}
                  table={table}
                  removable={row.gradeIds !== null && !(asking && row.saved)}
                  asking={asking}
                  onChange={(next) => change(row.key, next)}
                  onRemove={() =>
                    row.saved
                      ? change(row.key, { removed: !row.removed })
                      : setRows(rows!.filter((other) => other.key !== row.key))
                  }
                />
              ))
            : priceTableRanges(subject.rows).map((range) => (
                <SavedRow
                  key={range.gradeIds?.join('-') ?? 'all'}
                  gradeIds={range.gradeIds}
                  row={range.rows[0]!}
                  table={table}
                  asking={asking}
                />
              ))}
        </ul>
        {drafts ? (
          <div className="border-t border-border/60 px-4 py-2 sm:px-5">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => add(subject.subjectId)}
            >
              <Plus aria-hidden />
              {asking ? 'Add a rate for some grades' : 'Add a price for some grades'}
            </Button>
          </div>
        ) : null}
      </section>
    );
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          {picker('payCurrency', 'Tutor pay in', [
            ...new Set([table.payCurrency, ...payCurrencies]),
          ])}
          {table.showsFamilyPrices
            ? picker('familyCurrency', 'Family prices in', table.familyCurrencies)
            : null}
        </div>
        {canEdit && !rows && table.subjects.length ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void open()}>
            <Pencil aria-hidden />
            {asking ? 'Ask for new rates' : 'Edit prices'}
          </Button>
        ) : null}
      </div>
      {table.showsFamilyPrices && table.familyCurrency !== table.academyCurrency ? (
        <p className="text-sm text-muted-foreground">
          {`Without a ${table.familyCurrency} price, the ${table.academyCurrency} one is converted for families who pay in ${table.familyCurrency}. Once a class is booked, its price stays fixed.`}
        </p>
      ) : null}
      {rows ? (
        <form
          aria-label={asking ? 'Ask for new rates' : 'Edit prices'}
          className="space-y-4"
          onSubmit={(event) => void submit(event)}
        >
          <p className="text-sm text-muted-foreground">
            {asking
              ? 'All rates are per hour. Change the ones you’d like changed; the rest stay as they are.'
              : 'All amounts are per hour. Leave one empty to use the usual price, shown in grey.'}
          </p>
          {list}
          {affected.length ? (
            <fieldset className="space-y-3 rounded-xl border border-border/60 p-4 sm:p-5">
              <legend className="px-1 text-sm font-semibold">Who gets the change?</legend>
              {(
                [
                  ['new', 'New bookings only'],
                  ['classes', 'Also these classes'],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name={`${id}-reach`}
                    checked={reach === value}
                    onChange={() => {
                      setReach(value);
                      setChosen(
                        value === 'classes'
                          ? affected
                              .filter(({ mixed }) => !mixed)
                              .map(({ room }) => room.classroomId)
                          : [],
                      );
                    }}
                  />
                  {label}
                </label>
              ))}
              {reach === 'classes' ? (
                <ul className="space-y-2">
                  {affected.map(({ room, mixed, tutorPayMinor, marginMinor }) => {
                    const boxId = `${id}-class-${room.classroomId}`;
                    const title = room.classroom ?? 'Class';
                    return (
                      <li key={room.classroomId} className="flex items-start gap-2">
                        <AdminNativeCheckbox
                          id={boxId}
                          disabled={mixed}
                          checked={!mixed && chosen.includes(room.classroomId)}
                          onChange={(event) =>
                            setChosen(
                              event.target.checked
                                ? [...chosen, room.classroomId]
                                : chosen.filter((entry) => entry !== room.classroomId),
                            )
                          }
                        />
                        <div className="min-w-0 text-sm">
                          <label htmlFor={boxId} className="font-medium">
                            {title}
                          </label>
                          <p className="text-muted-foreground">
                            {mixed ? (
                              <>
                                Its students are in grades with different prices.{' '}
                                {classHref ? (
                                  <Link
                                    className="text-primary hover:underline"
                                    href={classHref(room.classroomId)}
                                  >
                                    Change it on the class’s page
                                  </Link>
                                ) : null}
                              </>
                            ) : tutorPayMinor && room.tutorHourlyMinor !== null ? (
                              `Tutor gets ${money(room.tutorHourlyMinor)} → ${money(tutorPayMinor)} an hour.`
                            ) : (
                              'Uses the new price.'
                            )}
                            {marginMinor !== null && marginMinor < 0 && room.margin ? (
                              <span className="text-warning">
                                {` The academy would lose ${formatMinor(-marginMinor, room.margin.currency)} an hour.`}
                              </span>
                            ) : null}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {affected.length === 1
                    ? '1 class keeps its prices.'
                    : `${affected.length} classes keep their prices.`}
                </p>
              )}
            </fieldset>
          ) : null}
          {asking ? (
            <AdminField id={`${id}-reason`} label="Anything the academy should know?">
              <Input id={`${id}-reason`} name="reason" maxLength={1000} />
            </AdminField>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <AdminField id={`${id}-start`} label="Starts" required>
                <Input
                  id={`${id}-start`}
                  name="effectiveFrom"
                  type="date"
                  required
                  min={today()}
                  defaultValue={today()}
                />
              </AdminField>
              <AdminField id={`${id}-reason`} label="Reason" required>
                <Input id={`${id}-reason`} name="reason" required maxLength={500} />
              </AdminField>
            </div>
          )}
          <AdminFormStatus error={error} />
          <div className="flex items-center justify-end gap-2">
            {changes.length ? (
              <Badge variant="outline" className="font-normal text-muted-foreground">
                {changes.length === 1 ? '1 change' : `${changes.length} changes`}
              </Badge>
            ) : null}
            <Button type="button" variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {asking ? 'Send to the academy' : 'Save prices'}
            </Button>
          </div>
        </form>
      ) : (
        list
      )}
    </div>
  );
}
