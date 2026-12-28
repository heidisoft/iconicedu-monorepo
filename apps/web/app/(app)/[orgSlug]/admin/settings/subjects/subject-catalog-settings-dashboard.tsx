'use client';

import { cn } from '@iconicedu/ui-web/lib/utils';
import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { OrgSubjectCatalogItemVM } from '@iconicedu/shared-types';
import {
  Badge,
  Button,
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
import { adjustment, fromMinor } from '../payments/effective-settings';
import { useBillingSettings } from '../payments/use-billing-settings';
import { createSubject, listSubjects, updateSubject } from './subject-catalog-client';
import { useCanPriceSubjects } from './subject-access';

type SubjectCatalogSettingsDashboardProps = {
  orgId: string;
  /** `/${orgSlug}/admin/settings/subjects` */
  basePath: string;
};

export function formatUsageLabel(input: {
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
  basePath,
}: SubjectCatalogSettingsDashboardProps) {
  const router = useRouter();
  const canPrice = useCanPriceSubjects();
  const { load } = useBillingSettings(orgId, canPrice);
  const billing = load.kind === 'ready' ? load.data : null;
  const [items, setItems] = React.useState<OrgSubjectCatalogItemVM[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [isSaving, setIsSaving] = React.useState(false);
  const [search, setSearch] = React.useState('');
  const [newSubject, setNewSubject] = React.useState('');
  const [adding, setAdding] = React.useState(false);

  const loadSubjects = React.useCallback(async () => {
    setIsLoading(true);
    try {
      setItems(await listSubjects(orgId));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to load subjects.');
    } finally {
      setIsLoading(false);
    }
  }, [orgId]);

  React.useEffect(() => {
    void loadSubjects();
  }, [loadSubjects]);

  const filteredItems = React.useMemo(() => {
    const normalized = search.trim().toLowerCase();
    if (!normalized) {
      return items;
    }
    return items.filter(
      (item) =>
        item.subject.toLowerCase().includes(normalized) ||
        item.subjectKey.toLowerCase().includes(normalized),
    );
  }, [search, items]);

  const handleAddSubject = async () => {
    const key = normalizeSubjectKey(newSubject);
    if (!key) return;
    setIsSaving(true);
    try {
      await createSubject({ orgId, subject: newSubject });
      // Straight to the subject's page, where what it still needs is listed.
      const added = (await listSubjects(orgId)).find((item) => item.subjectKey === key);
      toast.success('Subject added');
      if (added) {
        router.push(`${basePath}/${added.id}`);
        return;
      }
      setAdding(false);
      setNewSubject('');
      await loadSubjects();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to add subject.');
    } finally {
      setIsSaving(false);
    }
  };

  const toggleSubject = async (subjectId: string, isActive: boolean) => {
    setIsSaving(true);
    try {
      await updateSubject({ orgId, subjectId, isActive });
      await loadSubjects();
      toast.success(isActive ? 'Subject restored' : 'Subject hidden from new selections');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to update subject.');
    } finally {
      setIsSaving(false);
    }
  };

  const currentPrices = (subjectId: string) => {
    const inUse = (row: { current: boolean; currency: string }) =>
      row.current && row.currency === billing?.currency;
    return {
      rate:
        billing?.pricingDefaults.find(
          (row) =>
            inUse(row) && row.kind === 'subject_rate' && row.subjectId === subjectId,
        ) ??
        billing?.pricingDefaults.find(
          (row) => inUse(row) && row.kind === 'organization_rate',
        ),
      range:
        billing?.rateBounds.find((row) => inUse(row) && row.subjectId === subjectId) ??
        billing?.rateBounds.find((row) => inUse(row) && !row.subjectId),
    };
  };
  const needsSetup = (subjectId: string) =>
    !!billing?.subjects.find((subject) => subject.id === subjectId)?.missing.length;

  if (isLoading && items.length === 0) {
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
        {items.length === 0 ? (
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
                {billing && (
                  <>
                    <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Default rate</TableHead>
                    <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Tutor range</TableHead>
                  </>
                )}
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
                    <Link
                      href={`${basePath}/${item.id}`}
                      className="block font-medium hover:underline"
                    >
                      {item.subject}
                    </Link>
                    <code className="text-xs text-muted-foreground">
                      {item.subjectKey}
                    </code>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {formatUsageLabel(item)}
                  </TableCell>
                  {billing && <PriceCells {...currentPrices(item.id)} />}
                  <TableCell>
                    <div className="flex flex-wrap gap-1.5">
                      {' '}
                      <Badge variant={item.isActive ? 'secondary' : 'outline'}>
                        {item.isActive ? 'Active' : 'Hidden'}
                      </Badge>
                      {needsSetup(item.id) && (
                        <Badge variant="outline" className="border-warning text-warning">
                          Can’t be booked yet
                        </Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="pr-6">
                    <AdminRowActions
                      name={item.subject}
                      editTitle="Edit subject"
                      disabled={isSaving}
                      onEdit={() => router.push(`${basePath}/${item.id}`)}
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
                  {canPrice &&
                    ' Next, set its rate and see what families need to book it.'}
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
    </>
  );
}

function PriceCells({
  rate,
  range,
}: {
  rate?: { currency: string; amount: number };
  range?: { minimum: number; maximum: number };
}) {
  const unset = <span className="text-muted-foreground">Not set</span>;
  return (
    <>
      <TableCell className="tabular-nums">
        {rate ? adjustment(rate.currency, 'fixed', rate.amount) : unset}
      </TableCell>
      <TableCell className="tabular-nums">
        {range ? `${fromMinor(range.minimum)}–${fromMinor(range.maximum)}` : unset}
      </TableCell>
    </>
  );
}
