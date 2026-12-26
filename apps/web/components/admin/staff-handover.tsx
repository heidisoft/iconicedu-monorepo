'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import type {
  StaffCandidateVM,
  StaffHandoverItemVM,
  StaffHandoverVM,
} from '@iconicedu/shared-types';
import { Badge, Button, toast } from '@iconicedu/ui-web';

import {
  AdminField,
  AdminFormActions,
  AdminFormStatus,
  AdminNativeCheckbox,
  AdminNativeSelect,
  AdminSubmitButton,
  AdminToggleField,
} from '@iconicedu/web/components/admin/admin-form';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { staffAssignmentsApi } from '@iconicedu/web/lib/api/staff-assignments';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong. Try again.';
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Moves what one person looks after, and their open support requests, to someone else
 * (ADR-029). Everything is chosen at first; a family's requests go with it.
 */
export function StaffHandover({
  orgId,
  accountId,
  startOpen = false,
}: {
  orgId: string;
  accountId: string;
  startOpen?: boolean;
}) {
  const id = React.useId();
  const router = useRouter();
  const api = React.useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const [open, setOpen] = React.useState(startOpen);
  const [work, setWork] = React.useState<StaffHandoverVM | null>(null);
  const [people, setPeople] = React.useState<StaffCandidateVM[]>([]);
  const [chosen, setChosen] = React.useState<ReadonlySet<string>>(new Set());
  const [others, setOthers] = React.useState(true);
  const [to, setTo] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  const load = React.useCallback(async () => {
    setError(null);
    try {
      const [next, candidates] = await Promise.all([
        staffAssignmentsApi.handover(api, orgId, accountId),
        staffAssignmentsApi.candidates(api, orgId),
      ]);
      setWork(next);
      setPeople(candidates);
      setChosen(
        new Set(
          [...(next.families ?? []), ...(next.classrooms ?? [])].map(
            (item) => item.assignmentId,
          ),
        ),
      );
    } catch (cause) {
      setError(messageOf(cause));
    }
  }, [api, orgId, accountId]);

  React.useEffect(() => {
    if (open) void load();
  }, [open, load]);

  if (!open) {
    return (
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        Hand over…
      </Button>
    );
  }
  if (!work) {
    return (
      <div className="flex flex-col items-start gap-3">
        {error ? (
          <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
            Try again
          </Button>
        ) : (
          <p role="status" className="text-sm text-muted-foreground">
            Loading what they look after
          </p>
        )}
        <AdminFormStatus error={error} />
      </div>
    );
  }

  const families = (work.families ?? []).filter((f) => chosen.has(f.assignmentId));
  const classrooms = (work.classrooms ?? []).filter((c) => chosen.has(c.assignmentId));
  const allFamilies = new Set((work.families ?? []).map((f) => f.targetId));
  const chosenFamilies = new Set(families.map((f) => f.targetId));
  const isOther = (request: StaffHandoverVM['requests'][number]) =>
    !request.familyIds.some((family) => allFamilies.has(family));
  const otherRequests = work.requests.filter(isOther);
  const requests = work.requests.filter((request) =>
    isOther(request)
      ? others
      : request.familyIds.some((family) => chosenFamilies.has(family)),
  );
  const nothing = !families.length && !classrooms.length && !requests.length;
  const summary = [
    families.length ? count(families.length, 'family', 'families') : null,
    classrooms.length ? count(classrooms.length, 'classroom', 'classrooms') : null,
    requests.length
      ? count(requests.length, 'open support request', 'open support requests')
      : null,
  ].filter(Boolean);
  const receiver = people.find((person) => person.profileId === to);
  const cannotAnswer =
    receiver && requests.length > 0 && !receiver.permissions.includes('support.answer');

  if (!work.families?.length && !work.classrooms?.length && !work.requests.length) {
    return (
      <p className="text-sm text-muted-foreground">
        {work.displayName} has nothing to hand over.
      </p>
    );
  }

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await staffAssignmentsApi.handOver(api, {
        orgId,
        accountId,
        toProfileId: to,
        assignmentIds: [...families, ...classrooms].map((item) => item.assignmentId),
        requestIds: requests.map((request) => request.id),
      });
      toast.success(`Handed over to ${receiver?.displayName ?? 'them'}.`);
      setTo('');
      await load();
      router.refresh();
    } catch (cause) {
      setError(messageOf(cause));
      if ((cause as { status?: number } | null)?.status === 409) {
        const reason = messageOf(cause);
        await load();
        setError(reason);
      }
    } finally {
      setSaving(false);
    }
  };

  const list = (title: string, items: StaffHandoverItemVM[] | null) =>
    items?.length ? (
      <fieldset className="flex max-h-64 min-w-0 flex-col gap-2 overflow-y-auto">
        <legend className="mb-2 text-sm font-medium">{title}</legend>
        {items.map((item) => (
          <AdminToggleField
            key={item.assignmentId}
            id={`${id}-${item.assignmentId}`}
            label={
              <>
                {item.name}{' '}
                <Badge variant="outline" className="font-normal">
                  {item.role === 'lead' ? 'Lead' : 'Team'}
                </Badge>
              </>
            }
          >
            <AdminNativeCheckbox
              id={`${id}-${item.assignmentId}`}
              checked={chosen.has(item.assignmentId)}
              disabled={saving}
              onChange={(event) => {
                const next = new Set(chosen);
                if (event.target.checked) next.add(item.assignmentId);
                else next.delete(item.assignmentId);
                setChosen(next);
              }}
            />
          </AdminToggleField>
        ))}
      </fieldset>
    ) : null;

  return (
    <form onSubmit={save} aria-label="Hand over" className="flex flex-col gap-4">
      <div className="grid gap-4 md:grid-cols-2">
        {list('Families, with their open support requests', work.families)}
        {list('Classrooms', work.classrooms)}
      </div>
      {otherRequests.length ? (
        <AdminToggleField
          id={`${id}-others`}
          label={
            allFamilies.size
              ? count(
                  otherRequests.length,
                  'other open support request',
                  'other open support requests',
                )
              : count(
                  otherRequests.length,
                  'open support request',
                  'open support requests',
                )
          }
        >
          <AdminNativeCheckbox
            id={`${id}-others`}
            checked={others}
            disabled={saving}
            onChange={(event) => setOthers(event.target.checked)}
          />
        </AdminToggleField>
      ) : null}
      <AdminField
        id={`${id}-to`}
        label="Hand over to"
        error={
          cannotAnswer
            ? `${receiver.displayName}’s role can’t answer support questions, so can’t take the open requests.`
            : undefined
        }
      >
        <AdminNativeSelect
          id={`${id}-to`}
          value={to}
          required
          disabled={saving}
          onChange={(event) => setTo(event.target.value)}
        >
          <option value="">Choose someone</option>
          {people
            .filter((person) => person.accountId !== accountId)
            .map((person) => (
              <option key={person.profileId} value={person.profileId}>
                {person.displayName}
              </option>
            ))}
        </AdminNativeSelect>
      </AdminField>
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {nothing ? 'Choose something to hand over.' : `Will move: ${summary.join(', ')}.`}{' '}
        Confidential requests only move when you can see them.
      </p>
      <AdminFormStatus error={error} />
      <AdminFormActions>
        <AdminSubmitButton
          pending={saving}
          pendingLabel="Moving…"
          disabled={nothing || !to || Boolean(cannotAnswer)}
        >
          Hand over
        </AdminSubmitButton>
      </AdminFormActions>
    </form>
  );
}
