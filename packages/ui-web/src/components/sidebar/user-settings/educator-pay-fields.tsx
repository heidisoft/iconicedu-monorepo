'use client';

import * as React from 'react';
import { Plus, X } from 'lucide-react';
import { payRangeText } from '@iconicedu/shared-types';
import type {
  GradeChoice,
  PayAskDraft,
  PayLineDraft,
  TutorPayOptionsVM,
} from '@iconicedu/shared-types';
import { currencyOptions, formatMinorMoney } from '@iconicedu/utils';
import { Button } from '@iconicedu/ui-web/ui/button';
import { Input } from '@iconicedu/ui-web/ui/input';
import { Label } from '@iconicedu/ui-web/ui/label';

const SELECT_CLASS =
  'bg-input/30 border-input focus-visible:border-ring focus-visible:ring-ring/50 h-9 w-full min-w-0 rounded-4xl border px-3 text-base outline-none focus-visible:ring-[3px] md:text-sm';

/** ADR-043 §2: the pay a tutor asks for at sign-up. One rate is enough. */
export function EducatorPayFields({
  draft,
  options,
  subjects,
  choices,
  onChange,
}: {
  draft: PayAskDraft;
  options: TutorPayOptionsVM | null;
  /** The subjects chosen just now. */
  subjects: readonly string[];
  choices: readonly GradeChoice[];
  onChange: (draft: PayAskDraft) => void;
}) {
  const id = React.useId();
  const { currency, lines } = draft;
  const range = payRangeText(options, currency, formatMinorMoney);
  const change = (key: string, next: Partial<PayLineDraft>) =>
    onChange({
      ...draft,
      lines: lines.map((line) => (line.key === key ? { ...line, ...next } : line)),
    });

  return (
    <fieldset className="space-y-3 sm:col-span-2" aria-describedby={`${id}-hint`}>
      <legend className="text-sm font-medium">Your pay</legend>
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        What you’d like to earn for an hour of teaching. One rate is enough.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${id}-currency`}>Paid in</Label>
          <select
            id={`${id}-currency`}
            value={currency}
            onChange={(event) => onChange({ ...draft, currency: event.target.value })}
            className={SELECT_CLASS}
          >
            <option value="">Choose a currency</option>
            {currencyOptions().map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-rate`}>Hourly rate</Label>
          <Input
            id={`${id}-rate`}
            inputMode="decimal"
            value={draft.rate}
            onChange={(event) => onChange({ ...draft, rate: event.target.value })}
            aria-describedby={range ? `${id}-range` : undefined}
          />
        </div>
      </div>
      {range ? (
        <p id={`${id}-range`} className="text-sm text-muted-foreground">
          {range}
        </p>
      ) : null}
      {lines.map((line, index) => (
        <div
          key={line.key}
          role="group"
          aria-label={`Different rate ${index + 1}`}
          className="grid items-end gap-3 rounded-xl border border-border/60 p-3 sm:grid-cols-[1fr_1fr_1fr_auto]"
        >
          <div className="space-y-2">
            <Label htmlFor={`${id}-${line.key}-subject`}>Subject</Label>
            <select
              id={`${id}-${line.key}-subject`}
              value={line.subject}
              onChange={(event) => change(line.key, { subject: event.target.value })}
              className={SELECT_CLASS}
            >
              {subjects.map((subject) => (
                <option key={subject} value={subject}>
                  {subject}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${id}-${line.key}-grades`}>Grades</Label>
            <select
              id={`${id}-${line.key}-grades`}
              value={line.grades}
              onChange={(event) => change(line.key, { grades: event.target.value })}
              className={SELECT_CLASS}
            >
              {choices.map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {choice.label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${id}-${line.key}-rate`}>Rate</Label>
            <Input
              id={`${id}-${line.key}-rate`}
              inputMode="decimal"
              value={line.rate}
              onChange={(event) => change(line.key, { rate: event.target.value })}
            />
          </div>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="Remove this rate"
            onClick={() =>
              onChange({ ...draft, lines: lines.filter(({ key }) => key !== line.key) })
            }
          >
            <X aria-hidden />
          </Button>
        </div>
      ))}
      {subjects.length ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() =>
            onChange({
              ...draft,
              lines: [
                ...lines,
                {
                  key: String(Math.max(0, ...lines.map(({ key }) => Number(key))) + 1),
                  subject: subjects[0]!,
                  grades: 'all',
                  rate: draft.rate,
                },
              ],
            })
          }
        >
          <Plus aria-hidden />
          Different rate for a subject or grade
        </Button>
      ) : null}
    </fieldset>
  );
}
