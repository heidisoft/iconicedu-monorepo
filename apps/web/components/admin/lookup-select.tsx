'use client';

import * as React from 'react';
import type { BillingLookupFamily, BillingLookupsVM } from '@iconicedu/shared-types';
import { Input } from '@iconicedu/ui-web';
import {
  AdminField,
  AdminNativeSelect,
} from '@iconicedu/web/components/admin/admin-form';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

export type LookupOption = { value: string; label: string };

type LookupsSource = { lookups?: () => Promise<BillingLookupsVM> };

const cache = new WeakMap<
  () => Promise<BillingLookupsVM>,
  Promise<BillingLookupsVM | null>
>();

const sources = new Map<string, LookupsSource>();

/** A lookups source for screens that have an org id but no billing operations client. */
export function billingLookupsSource(orgId: string): LookupsSource {
  let source = sources.get(orgId);
  if (!source) {
    source = {
      lookups: () =>
        createApiClient(createSupabaseBrowserClient()).get<BillingLookupsVM>(
          `/billing/${encodeURIComponent(orgId)}/lookups`,
          undefined,
          { cache: 'no-store' },
        ),
    };
    sources.set(orgId, source);
  }
  return source;
}

/**
 * The staff billing lookups (families with guardians and learners, subjects,
 * tutors, classrooms), loaded once per API client. `null` while loading or when
 * they are unavailable; forms then fall back to plain ID inputs.
 */
export function useBillingLookups(source: LookupsSource): BillingLookupsVM | null {
  return useBillingLookupsState(source).lookups;
}

/** As above, telling "still loading" from "unavailable". */
export function useBillingLookupsState(source: LookupsSource) {
  const load = source.lookups;
  const [state, setState] = React.useState<{
    lookups: BillingLookupsVM | null;
    loading: boolean;
  }>({ lookups: null, loading: Boolean(load) });
  React.useEffect(() => {
    if (!load) return;
    let pending = cache.get(load);
    if (!pending) {
      // Promise.resolve: a test double may return nothing at all.
      pending = Promise.resolve()
        .then(() => load())
        .then((value) => value ?? null)
        .catch(() => {
          cache.delete(load);
          return null;
        });
      cache.set(load, pending);
    }
    let cancelled = false;
    void pending.then((value) => {
      if (!cancelled) setState({ lookups: value, loading: false });
    });
    return () => {
      cancelled = true;
    };
  }, [load]);
  return state;
}

const toOptions = (
  rows: Array<{ id: string; name: string }> | undefined,
): LookupOption[] => (rows ?? []).map((row) => ({ value: row.id, label: row.name }));

const familyById = (lookups: BillingLookupsVM, familyId?: string | null) =>
  familyId ? lookups.families?.find((family) => family.id === familyId) : undefined;

/** Option builders for the common lookups; null while lookups are unavailable. */
export const lookupOptions = {
  families: (lookups: BillingLookupsVM | null) =>
    lookups ? toOptions(lookups.families) : null,
  subjects: (lookups: BillingLookupsVM | null) =>
    lookups ? toOptions(lookups.subjects) : null,
  tutors: (lookups: BillingLookupsVM | null) =>
    lookups ? toOptions(lookups.tutors) : null,
  classrooms: (lookups: BillingLookupsVM | null) =>
    lookups ? toOptions(lookups.classrooms) : null,
  /** Enrollments, optionally only one family's. */
  enrollments: (lookups: BillingLookupsVM | null, familyId?: string | null) =>
    lookups
      ? toOptions(
          familyId
            ? lookups.enrollments?.filter((row) => row.familyId === familyId)
            : lookups.enrollments,
        )
      : null,
  /** The family an enrollment bills, from the lookups. */
  enrollmentFamily: (lookups: BillingLookupsVM | null, enrollmentId?: string | null) =>
    lookups?.enrollments?.find((row) => row.id === enrollmentId)?.familyId ?? null,
  /** A family's guardians, or every guardian (labelled with the family) when none is chosen. */
  guardians: (lookups: BillingLookupsVM | null, familyId?: string | null) =>
    lookups ? familyPeople(lookups, familyId, 'guardians') : null,
  /** A family's learners, or every learner (labelled with the family) when none is chosen. */
  learners: (lookups: BillingLookupsVM | null, familyId?: string | null) =>
    lookups ? familyPeople(lookups, familyId, 'learners') : null,
};

function familyPeople(
  lookups: BillingLookupsVM,
  familyId: string | null | undefined,
  key: keyof Pick<BillingLookupFamily, 'guardians' | 'learners'>,
): LookupOption[] {
  const family = familyById(lookups, familyId);
  if (family) return toOptions(family[key]);
  return (lookups.families ?? []).flatMap((entry) =>
    (entry[key] ?? []).map((person) => ({
      value: person.id,
      label: `${person.name} (${entry.name})`,
    })),
  );
}

/** The display name for an id, from the lookups, or the id itself. */
export function lookupName(options: LookupOption[] | null, id: string) {
  return options?.find((option) => option.value === id)?.label ?? id;
}

/**
 * A form field that picks a record by name. With options it is a select whose
 * value is the id; without (lookups loading or unavailable) it is a text input
 * for the id, so the form still works.
 */
export function LookupSelect({
  id,
  name,
  label,
  options,
  required,
  placeholder = 'Choose…',
  defaultValue,
  value,
  onChange,
  description,
}: {
  id: string;
  name: string;
  label: React.ReactNode;
  options: LookupOption[] | null;
  required?: boolean;
  placeholder?: string;
  defaultValue?: string;
  value?: string;
  onChange?: (value: string) => void;
  description?: React.ReactNode;
}) {
  const controlled = value !== undefined;
  return (
    <AdminField id={id} label={label} required={required} description={description}>
      {options ? (
        <AdminNativeSelect
          id={id}
          name={name}
          required={required}
          {...(controlled ? { value } : { defaultValue: defaultValue ?? '' })}
          onChange={(event) => onChange?.(event.target.value)}
        >
          <option value="" disabled={required}>
            {required ? placeholder : 'None'}
          </option>
          {(controlled ? value : defaultValue) &&
          !options.some(
            (option) => option.value === (controlled ? value : defaultValue),
          ) ? (
            <option value={controlled ? value : defaultValue}>
              {controlled ? value : defaultValue}
            </option>
          ) : null}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </AdminNativeSelect>
      ) : (
        <Input
          id={id}
          name={name}
          required={required}
          {...(controlled ? { value } : { defaultValue })}
          onChange={(event) => onChange?.(event.target.value)}
          placeholder="ID"
        />
      )}
    </AdminField>
  );
}
