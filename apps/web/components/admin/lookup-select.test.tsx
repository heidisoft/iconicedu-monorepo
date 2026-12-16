import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { BillingLookupsVM } from '@iconicedu/shared-types';
import {
  LookupSelect,
  lookupName,
  lookupOptions,
  useBillingLookups,
} from './lookup-select';

vi.mock('@iconicedu/web/lib/api/http-client', () => ({ createApiClient: () => ({}) }));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const lookups: BillingLookupsVM = {
  subjects: [{ id: 'subject-1', name: 'Maths' }],
  families: [
    {
      id: 'family-1',
      name: 'Rivera',
      guardians: [{ id: 'guardian-1', name: 'Ana Rivera' }],
      learners: [{ id: 'learner-1', name: 'Leo Rivera' }],
      timezone: 'America/New_York',
    },
    {
      id: 'family-2',
      name: 'Chen',
      guardians: [{ id: 'guardian-2', name: 'Wei Chen' }],
      learners: [],
      timezone: null,
    },
  ],
  tutors: [{ id: 'tutor-1', name: 'Priya' }],
  classrooms: [{ id: 'space-1', name: 'Leo · Maths' }],
  enrollments: [
    { id: 'enrollment-1', familyId: 'family-1', name: 'Leo · Maths' },
    { id: 'enrollment-2', familyId: 'family-2', name: 'Mia · English' },
  ],
};

describe('lookupOptions', () => {
  it('narrows people and enrollments to a family, or labels them with it', () => {
    expect(lookupOptions.guardians(lookups, 'family-2')).toEqual([
      { value: 'guardian-2', label: 'Wei Chen' },
    ]);
    expect(lookupOptions.guardians(lookups)).toEqual([
      { value: 'guardian-1', label: 'Ana Rivera (Rivera)' },
      { value: 'guardian-2', label: 'Wei Chen (Chen)' },
    ]);
    expect(lookupOptions.enrollments(lookups, 'family-1')).toEqual([
      { value: 'enrollment-1', label: 'Leo · Maths' },
    ]);
    expect(lookupOptions.enrollmentFamily(lookups, 'enrollment-2')).toBe('family-2');
    expect(lookupOptions.families(null)).toBeNull();
    expect(lookupName(lookupOptions.families(lookups), 'family-1')).toBe('Rivera');
    expect(lookupName(lookupOptions.families(lookups), 'unknown')).toBe('unknown');
  });
});

describe('LookupSelect', () => {
  it('is a select of names that submits the id', () => {
    render(
      <LookupSelect
        id="family"
        name="familyId"
        label="Family"
        required
        options={lookupOptions.families(lookups)}
        defaultValue="family-2"
      />,
    );
    const select = screen.getByLabelText('Family') as HTMLSelectElement;
    expect(select.tagName).toBe('SELECT');
    expect(select.value).toBe('family-2');
    expect(screen.getByRole('option', { name: 'Rivera' })).toHaveValue('family-1');
  });

  it('falls back to an id input while names are unavailable', () => {
    render(<LookupSelect id="family" name="familyId" label="Family" options={null} />);
    expect(screen.getByLabelText('Family').tagName).toBe('INPUT');
  });
});

describe('useBillingLookups', () => {
  function Probe({ source }: { source: { lookups?: () => Promise<BillingLookupsVM> } }) {
    const value = useBillingLookups(source);
    return (
      <p>{value ? value.families.map((family) => family.name).join(', ') : 'none'}</p>
    );
  }

  it('loads once per source and shares the result', async () => {
    const load = vi.fn(async () => lookups);
    const source = { lookups: load };
    render(
      <>
        <Probe source={source} />
        <Probe source={source} />
      </>,
    );
    await waitFor(() => expect(screen.getAllByText('Rivera, Chen')).toHaveLength(2));
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('stays empty when the lookups fail', async () => {
    const load = vi.fn(async () => {
      throw new Error('forbidden');
    });
    render(<Probe source={{ lookups: load }} />);
    await waitFor(() => expect(load).toHaveBeenCalled());
    expect(screen.getByText('none')).toBeInTheDocument();
  });
});
