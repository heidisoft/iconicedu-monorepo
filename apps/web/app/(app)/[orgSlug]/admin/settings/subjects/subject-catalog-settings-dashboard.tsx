'use client';

import { cn } from '@iconicedu/ui-web/lib/utils';
import * as React from 'react';
import type { OrgSubjectCatalogSnapshotVM } from '@iconicedu/shared-types';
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
  const [isLoading, setIsLoading] = React.useState(true);
  const [isSaving, setIsSaving] = React.useState(false);
  const [search, setSearch] = React.useState('');
  const [newSubject, setNewSubject] = React.useState('');
  const [editingSubjectId, setEditingSubjectId] = React.useState<string | null>(null);
  const [editingSubjectValue, setEditingSubjectValue] = React.useState('');
  const [editingSubjectKeyValue, setEditingSubjectKeyValue] = React.useState('');
  const [isEditingKeyDirty, setIsEditingKeyDirty] = React.useState(false);
  const [adding, setAdding] = React.useState(false);

  const loadSnapshot = React.useCallback(async () => {
    setIsLoading(true);
    try {
      const response = await fetch(
        `/api/admin/settings/subjects?orgId=${encodeURIComponent(orgId)}`,
      );
      const payload = (await response.json()) as {
        success?: boolean;
        message?: string;
        data?: OrgSubjectCatalogSnapshotVM;
      };
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.message ?? 'Failed to load subject catalog.');
      }
      setSnapshot(payload.data);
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
    [editingSubjectKeyValue, editingSubjectValue, loadSnapshot, orgId],
  );

  const closeEdit = () => {
    setEditingSubjectId(null);
    setEditingSubjectValue('');
    setEditingSubjectKeyValue('');
    setIsEditingKeyDirty(false);
  };
  const editingItem = snapshot.items.find((item) => item.id === editingSubjectId);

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
                    <Badge variant={item.isActive ? 'secondary' : 'outline'}>
                      {item.isActive ? 'Active' : 'Hidden'}
                    </Badge>
                  </TableCell>
                  <TableCell className="pr-6">
                    <AdminRowActions
                      name={item.subject}
                      editTitle="Edit subject"
                      disabled={isSaving}
                      onEdit={() => {
                        setEditingSubjectId(item.id);
                        setEditingSubjectValue(item.subject);
                        setEditingSubjectKeyValue(item.subjectKey);
                        setIsEditingKeyDirty(false);
                      }}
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
          <DialogContent className="sm:max-w-md">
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
                    !normalizeSubjectKey(editingSubjectKeyValue)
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
