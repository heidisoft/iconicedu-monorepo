'use client';

import { cn } from '@iconicedu/ui-web/lib/utils';
import * as React from 'react';
import type {
  BillingSettingsOverviewVM,
  OrgSubjectCatalogSnapshotVM,
} from '@iconicedu/shared-types';
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenuItem,
  Input,
  Search,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from '@iconicedu/ui-web';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@iconicedu/ui-web/ui/input-group';
import { Eye, EyeOff, Plus } from 'lucide-react';
import { AdminRowActions } from '@iconicedu/web/components/admin/admin-row-actions';
import {
  AdminField,
  AdminSubmitButton,
  AdminToggleField,
} from '@iconicedu/web/components/admin/admin-form';
import { AdminListSkeleton } from '@iconicedu/web/components/admin/admin-skeletons';
import {
  AdminEmptyState,
  AdminTableCard,
} from '@iconicedu/web/components/admin/admin-table-card';
import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_ROW_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import { normalizeSubjectKey } from '@iconicedu/web/lib/subjects/utils';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

type SubjectCatalogSettingsDashboardProps = {
  orgId: string;
};

function formatUsageLabel(input: {
  learningSpaceCount: number;
  educatorProfileCount: number;
}) {
  const parts: string[] = [];
  if (input.learningSpaceCount) {
    parts.push(
      `${input.learningSpaceCount} classroom${input.learningSpaceCount === 1 ? '' : 's'}`,
    );
  }
  if (input.educatorProfileCount) {
    parts.push(
      `${input.educatorProfileCount} educator${input.educatorProfileCount === 1 ? '' : 's'}`,
    );
  }
  return parts.length ? parts.join(' • ') : 'Not used yet';
}

export function SubjectCatalogSettingsDashboard({
  orgId,
}: SubjectCatalogSettingsDashboardProps) {
  const [snapshot, setSnapshot] = React.useState<OrgSubjectCatalogSnapshotVM>({
    items: [],
  });
  const [billing, setBilling] = React.useState<BillingSettingsOverviewVM | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [isSaving, setIsSaving] = React.useState(false);
  const [search, setSearch] = React.useState('');
  const [newSubject, setNewSubject] = React.useState('');
  const [editingSubjectId, setEditingSubjectId] = React.useState<string | null>(null);
  const [editingSubjectValue, setEditingSubjectValue] = React.useState('');
  const [editingSubjectKeyValue, setEditingSubjectKeyValue] = React.useState('');
  const [isEditingKeyDirty, setIsEditingKeyDirty] = React.useState(false);
  const [adding, setAdding] = React.useState(false);
  const [defaultRate, setDefaultRate] = React.useState('');
  const [minimumRate, setMinimumRate] = React.useState('');
  const [maximumRate, setMaximumRate] = React.useState('');
  const [allowTutorSubmission, setAllowTutorSubmission] = React.useState(false);
  const [requireStaffApproval, setRequireStaffApproval] = React.useState(true);
  const [effectiveFrom, setEffectiveFrom] = React.useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [changeReason, setChangeReason] = React.useState('');

  const loadSnapshot = React.useCallback(async () => {
    setIsLoading(true);
    try {
      const api = createApiClient(createSupabaseBrowserClient());
      const [response, billingOverview] = await Promise.all([
        fetch(`/api/admin/settings/subjects?orgId=${encodeURIComponent(orgId)}`),
        api
          .get<BillingSettingsOverviewVM>(`/billing/${orgId}/settings/overview`)
          .catch(() => null),
      ]);
      const payload = (await response.json()) as {
        success?: boolean;
        message?: string;
        data?: OrgSubjectCatalogSnapshotVM;
      };
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.message ?? 'Failed to load subject catalog.');
      }
      setSnapshot(payload.data);
      setBilling(billingOverview);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Failed to load subject catalog.',
      );
    } finally {
      setIsLoading(false);
    }
  }, [orgId]);

  React.useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  const filteredItems = React.useMemo(() => {
    const normalized = search.trim().toLowerCase();
    if (!normalized) {
      return snapshot.items;
    }
    return snapshot.items.filter(
      (item) =>
        item.subject.toLowerCase().includes(normalized) ||
        item.subjectKey.toLowerCase().includes(normalized),
    );
  }, [search, snapshot.items]);

  const handleAddSubject = React.useCallback(async () => {
    if (!newSubject.trim()) {
      return;
    }
    setIsSaving(true);
    try {
      const response = await fetch('/api/admin/settings/subjects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgId, subject: newSubject }),
      });
      const payload = (await response.json()) as { success?: boolean; message?: string };
      if (!response.ok || !payload.success) {
        throw new Error(payload.message ?? 'Failed to add subject.');
      }
      setNewSubject('');
      setAdding(false);
      await loadSnapshot();
      toast.success('Subject saved');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to add subject.');
    } finally {
      setIsSaving(false);
    }
  }, [loadSnapshot, newSubject, orgId]);

  const toggleSubject = React.useCallback(
    async (subjectId: string, isActive: boolean) => {
      setIsSaving(true);
      try {
        const response = await fetch('/api/admin/settings/subjects', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orgId, subjectId, isActive }),
        });
        const payload = (await response.json()) as {
          success?: boolean;
          message?: string;
        };
        if (!response.ok || !payload.success) {
          throw new Error(payload.message ?? 'Failed to update subject.');
        }
        await loadSnapshot();
        toast.success(
          isActive ? 'Subject restored' : 'Subject hidden from new selections',
        );
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Failed to update subject.');
      } finally {
        setIsSaving(false);
      }
    },
    [loadSnapshot, orgId],
  );

  const handleRenameSubject = React.useCallback(
    async (subjectId: string) => {
      if (!editingSubjectValue.trim()) {
        return;
      }
      setIsSaving(true);
      try {
        const response = await fetch('/api/admin/settings/subjects', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orgId,
            subjectId,
            subject: editingSubjectValue,
            subjectKey: editingSubjectKeyValue,
          }),
        });
        const payload = (await response.json()) as {
          success?: boolean;
          message?: string;
        };
        if (!response.ok || !payload.success) {
          throw new Error(payload.message ?? 'Failed to rename subject.');
        }
        if (billing) {
          const api = createApiClient(createSupabaseBrowserClient());
          const currency = billing.currency ?? 'USD';
          const toMinor = (value: string) => Math.round(Number(value) * 100);
          await Promise.all([
            api.post(`/billing/${orgId}/pricing/defaults`, {
              subjectId,
              kind: 'subject_rate',
              currency,
              amount: toMinor(defaultRate),
              effectiveFrom,
              reason: changeReason,
            }),
            api.post(`/billing/${orgId}/pricing/rate-bounds`, {
              subjectId,
              currency,
              minimum: toMinor(minimumRate),
              maximum: toMinor(maximumRate),
              allowTutorSubmission,
              requireStaffApproval,
              effectiveFrom,
              reason: changeReason,
            }),
          ]);
        }
        setEditingSubjectId(null);
        setEditingSubjectValue('');
        setEditingSubjectKeyValue('');
        setIsEditingKeyDirty(false);
        await loadSnapshot();
        toast.success('Subject updated');
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Failed to update subject.');
      } finally {
        setIsSaving(false);
      }
    },
    [
      allowTutorSubmission,
      billing,
      changeReason,
      defaultRate,
      editingSubjectKeyValue,
      editingSubjectValue,
      effectiveFrom,
      loadSnapshot,
      maximumRate,
      minimumRate,
      orgId,
      requireStaffApproval,
    ],
  );

  const currentCommercial = React.useCallback(
    (subjectId: string) => {
      const rate = billing?.pricingDefaults.find(
        (row) =>
          row.current && row.kind === 'subject_rate' && row.subjectId === subjectId,
      );
      const bounds =
        billing?.rateBounds.find((row) => row.current && row.subjectId === subjectId) ??
        billing?.rateBounds.find((row) => row.current && !row.subjectId);
      return { rate, bounds };
    },
    [billing],
  );

  const beginEdit = (item: OrgSubjectCatalogSnapshotVM['items'][number]) => {
    const commercial = currentCommercial(item.id);
    setEditingSubjectId(item.id);
    setEditingSubjectValue(item.subject);
    setEditingSubjectKeyValue(item.subjectKey);
    setIsEditingKeyDirty(false);
    setDefaultRate(commercial.rate ? (commercial.rate.amount / 100).toFixed(2) : '');
    setMinimumRate(commercial.bounds ? (commercial.bounds.minimum / 100).toFixed(2) : '');
    setMaximumRate(commercial.bounds ? (commercial.bounds.maximum / 100).toFixed(2) : '');
    setAllowTutorSubmission(commercial.bounds?.allowTutorSubmission ?? false);
    setRequireStaffApproval(commercial.bounds?.requireStaffApproval ?? true);
    setEffectiveFrom(new Date().toISOString().slice(0, 10));
    setChangeReason('');
  };

  const closeEdit = () => {
    setEditingSubjectId(null);
    setEditingSubjectValue('');
    setEditingSubjectKeyValue('');
    setIsEditingKeyDirty(false);
  };
  const editingItem = snapshot.items.find((item) => item.id === editingSubjectId);
  const commercialFieldsInvalid = billing
    ? !defaultRate ||
      !minimumRate ||
      !maximumRate ||
      Number(minimumRate) > Number(maximumRate) ||
      !effectiveFrom ||
      !changeReason.trim()
    : false;

  if (isLoading && snapshot.items.length === 0) {
    return (
      <div role="status" aria-busy="true">
        <span className="sr-only">Loading subject catalog…</span>
        <AdminListSkeleton rows={5} columns={3} />
      </div>
    );
  }

  return (
    <>
      <AdminTableCard
        loading={isLoading || isSaving}
        loadingLabel="Saving subjects"
        toolbar={
          <>
            <InputGroup className="lg:max-w-sm">
              <InputGroupAddon>
                <Search className="size-4" />
              </InputGroupAddon>
              <InputGroupInput
                aria-label="Search subjects"
                placeholder="Search subjects"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </InputGroup>
            <Button size="sm" onClick={() => setAdding(true)} disabled={isSaving}>
              <Plus className="size-4" aria-hidden />
              New subject
            </Button>
          </>
        }
      >
        {snapshot.items.length === 0 ? (
          <AdminEmptyState
            className="m-6"
            title="No subjects yet"
            description="Active subjects appear in classroom, educator and class-request pickers."
          />
        ) : filteredItems.length === 0 ? (
          <p className="px-6 py-10 text-center text-sm text-muted-foreground">
            No subjects match the filter.
          </p>
        ) : (
          <Table className={ADMIN_TABLE_CLASS} aria-label="Subject catalog">
            <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
              <TableRow>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>
                  Subject
                </TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Used in</TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Default rate</TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Tutor range</TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Status</TableHead>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pr-6 text-right')}>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredItems.map((item) => (
                <TableRow key={item.id} className={ADMIN_TABLE_ROW_CLASS}>
                  <TableCell className="py-3 pl-6">
                    <p className="font-medium">{item.subject}</p>
                    <code className="text-xs text-muted-foreground">
                      {item.subjectKey}
                    </code>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {formatUsageLabel(item)}
                  </TableCell>
                  <TableCell>
                    {currentCommercial(item.id).rate ? (
                      <span className="font-medium tabular-nums">
                        {billing?.currency ?? 'USD'}{' '}
                        {(currentCommercial(item.id).rate!.amount / 100).toFixed(2)}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Not set</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {currentCommercial(item.id).bounds ? (
                      <span className="tabular-nums">
                        {(currentCommercial(item.id).bounds!.minimum / 100).toFixed(2)}–
                        {(currentCommercial(item.id).bounds!.maximum / 100).toFixed(2)}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Not set</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge variant={item.isActive ? 'secondary' : 'outline'}>
                      {item.isActive ? 'Active' : 'Hidden'}
                    </Badge>
                  </TableCell>
                  <TableCell className="pr-6">
                    <AdminRowActions
                      name={item.subject}
                      editTitle="Edit subject"
                      disabled={isSaving}
                      onEdit={() => beginEdit(item)}
                    >
                      <DropdownMenuItem
                        onSelect={() => void toggleSubject(item.id, !item.isActive)}
                      >
                        {item.isActive ? (
                          <EyeOff className="size-4" />
                        ) : (
                          <Eye className="size-4" />
                        )}
                        {item.isActive ? 'Hide from new selections' : 'Restore'}
                      </DropdownMenuItem>
                    </AdminRowActions>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </AdminTableCard>

      {adding && (
        <Dialog open onOpenChange={(open) => !open && !isSaving && setAdding(false)}>
          <DialogContent className="sm:max-w-md">
            <form
              className="space-y-4"
              aria-label="New subject"
              onSubmit={(event) => {
                event.preventDefault();
                void handleAddSubject();
              }}
            >
              <DialogHeader>
                <DialogTitle>New subject</DialogTitle>
                <DialogDescription>
                  It appears in classroom, educator and class-request pickers straight
                  away.
                </DialogDescription>
              </DialogHeader>
              <AdminField id="new-subject" label="Subject name" required>
                <Input
                  id="new-subject"
                  value={newSubject}
                  required
                  autoFocus
                  placeholder="Mathematics"
                  onChange={(event) => setNewSubject(event.target.value)}
                  disabled={isSaving}
                />
              </AdminField>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setAdding(false)}
                  disabled={isSaving}
                >
                  Cancel
                </Button>
                <AdminSubmitButton pending={isSaving} disabled={!newSubject.trim()}>
                  Add subject
                </AdminSubmitButton>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}

      {editingItem && (
        <Dialog open onOpenChange={(open) => !open && !isSaving && closeEdit()}>
          <DialogContent className="sm:max-w-2xl">
            <form
              className="space-y-4"
              aria-label={`Edit ${editingItem.subject}`}
              onSubmit={(event) => {
                event.preventDefault();
                void handleRenameSubject(editingItem.id);
              }}
            >
              <DialogHeader>
                <DialogTitle>Edit {editingItem.subject}</DialogTitle>
                <DialogDescription>
                  {formatUsageLabel(editingItem)}. Renaming updates every place that uses
                  it.
                </DialogDescription>
              </DialogHeader>
              <AdminField id="edit-subject-name" label="Subject name" required>
                <Input
                  id="edit-subject-name"
                  value={editingSubjectValue}
                  required
                  onChange={(event) => {
                    const nextValue = event.target.value;
                    setEditingSubjectValue(nextValue);
                    if (!isEditingKeyDirty) {
                      setEditingSubjectKeyValue(normalizeSubjectKey(nextValue));
                    }
                  }}
                  disabled={isSaving}
                />
              </AdminField>
              <AdminField
                id="edit-subject-key"
                label="Machine name"
                description="Used in links and imports. Lowercase, with dashes."
              >
                <Input
                  id="edit-subject-key"
                  value={editingSubjectKeyValue}
                  className="font-mono"
                  onChange={(event) => {
                    setEditingSubjectKeyValue(event.target.value);
                    setIsEditingKeyDirty(true);
                  }}
                  disabled={isSaving}
                />
              </AdminField>
              {billing ? (
                <fieldset className="grid gap-4 rounded-lg border border-border/60 p-4 sm:grid-cols-2">
                  <legend className="px-1 text-sm font-semibold">Tutor pricing</legend>
                  <AdminField
                    id="edit-default-rate"
                    label={`Default tutor rate (${billing.currency ?? 'USD'})`}
                    required
                  >
                    <Input
                      id="edit-default-rate"
                      type="number"
                      min="0"
                      step="0.01"
                      value={defaultRate}
                      onChange={(event) => setDefaultRate(event.target.value)}
                      required
                    />
                  </AdminField>
                  <AdminField id="edit-effective-from" label="Effective from" required>
                    <Input
                      id="edit-effective-from"
                      type="date"
                      value={effectiveFrom}
                      onChange={(event) => setEffectiveFrom(event.target.value)}
                      required
                    />
                  </AdminField>
                  <AdminField id="edit-minimum-rate" label="Minimum tutor rate" required>
                    <Input
                      id="edit-minimum-rate"
                      type="number"
                      min="0"
                      step="0.01"
                      value={minimumRate}
                      onChange={(event) => setMinimumRate(event.target.value)}
                      required
                    />
                  </AdminField>
                  <AdminField id="edit-maximum-rate" label="Maximum tutor rate" required>
                    <Input
                      id="edit-maximum-rate"
                      type="number"
                      min="0"
                      step="0.01"
                      value={maximumRate}
                      onChange={(event) => setMaximumRate(event.target.value)}
                      required
                    />
                  </AdminField>
                  <AdminToggleField
                    id="edit-tutor-submission"
                    label="Tutors can propose their own rate"
                  >
                    <Checkbox
                      id="edit-tutor-submission"
                      checked={allowTutorSubmission}
                      onCheckedChange={(checked) =>
                        setAllowTutorSubmission(checked === true)
                      }
                    />
                  </AdminToggleField>
                  <AdminToggleField
                    id="edit-staff-approval"
                    label="Staff approval required"
                  >
                    <Checkbox
                      id="edit-staff-approval"
                      checked={requireStaffApproval}
                      onCheckedChange={(checked) =>
                        setRequireStaffApproval(checked === true)
                      }
                    />
                  </AdminToggleField>
                  <AdminField
                    id="edit-change-reason"
                    label="Reason for pricing change"
                    required
                    className="sm:col-span-2"
                  >
                    <Input
                      id="edit-change-reason"
                      value={changeReason}
                      onChange={(event) => setChangeReason(event.target.value)}
                      required
                      maxLength={500}
                    />
                  </AdminField>
                </fieldset>
              ) : null}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={closeEdit}
                  disabled={isSaving}
                >
                  Cancel
                </Button>
                <AdminSubmitButton
                  pending={isSaving}
                  disabled={
                    !editingSubjectValue.trim() ||
                    !normalizeSubjectKey(editingSubjectKeyValue) ||
                    commercialFieldsInvalid
                  }
                >
                  Save subject
                </AdminSubmitButton>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
