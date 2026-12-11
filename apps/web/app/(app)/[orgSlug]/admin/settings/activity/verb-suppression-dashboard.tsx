'use client';

import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_ROW_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import { cn } from '@iconicedu/ui-web/lib/utils';
import * as React from 'react';

import type {
  ActivityVerbCatalogItemVM,
  ActivityVerbSuppressionRuleVM,
  ActivityVerbSuppressionSnapshotVM,
} from '@iconicedu/shared-types';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Search,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Trash2,
  toast,
} from '@iconicedu/ui-web';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@iconicedu/ui-web/ui/input-group';
import { Plus } from 'lucide-react';
import {
  AdminField,
  AdminSubmitButton,
  AdminSwitchField,
} from '@iconicedu/web/components/admin/admin-form';
import { AdminEditorPanel } from '@iconicedu/web/components/admin/admin-editor-tabs';
import { AdminListSkeleton } from '@iconicedu/web/components/admin/admin-skeletons';
import {
  AdminEmptyState,
  AdminTableCard,
} from '@iconicedu/web/components/admin/admin-table-card';

type ActivityVerbSuppressionDashboardProps = {
  orgId: string;
};

function sortByDisplayName<T extends { displayName: string }>(rows: T[]) {
  return [...rows].sort((a, b) => a.displayName.localeCompare(b.displayName));
}

function findOrgRule(
  eventType: string,
  rules: ActivityVerbSuppressionRuleVM[],
): ActivityVerbSuppressionRuleVM | undefined {
  return rules.find((rule) => rule.scope === 'org' && rule.eventType === eventType);
}

function isEffectiveEnabled(eventType: string, rules: ActivityVerbSuppressionRuleVM[]) {
  return findOrgRule(eventType, rules)?.isEnabled ?? true;
}

export function ActivityVerbSuppressionDashboard({
  orgId,
}: ActivityVerbSuppressionDashboardProps) {
  const [isLoading, setIsLoading] = React.useState(true);
  const [isSaving, setIsSaving] = React.useState(false);
  const [search, setSearch] = React.useState('');
  const [snapshot, setSnapshot] = React.useState<ActivityVerbSuppressionSnapshotVM>({
    orgRules: [],
    actorRules: [],
    verbCatalog: [],
    profiles: [],
  });
  const [newActorProfileId, setNewActorProfileId] = React.useState<string>('');
  const [newActorEventType, setNewActorEventType] = React.useState<string>('');
  const [newActorEnabled, setNewActorEnabled] = React.useState<boolean>(false);

  const loadSnapshot = React.useCallback(async () => {
    setIsLoading(true);
    try {
      const response = await fetch(
        `/api/admin/activity/suppression?orgId=${encodeURIComponent(orgId)}`,
      );
      const payload = (await response.json()) as {
        success?: boolean;
        message?: string;
        data?: ActivityVerbSuppressionSnapshotVM;
      };

      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.message ?? 'Failed to load activity controls.');
      }
      setSnapshot(payload.data);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Failed to load activity controls.',
      );
    } finally {
      setIsLoading(false);
    }
  }, [orgId]);

  React.useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  const filteredVerbCatalog = React.useMemo(() => {
    const normalized = search.trim().toLowerCase();
    if (!normalized) {
      return snapshot.verbCatalog;
    }
    return snapshot.verbCatalog.filter((item) =>
      item.eventType.toLowerCase().includes(normalized),
    );
  }, [search, snapshot.verbCatalog]);

  const profileNameById = React.useMemo(() => {
    return new Map(
      snapshot.profiles.map((profile) => [profile.profileId, profile.displayName]),
    );
  }, [snapshot.profiles]);

  const knownVerbOptions = React.useMemo(
    () =>
      snapshot.verbCatalog.filter(
        (verb) => verb.isKnown && !verb.isReadOnly,
      ) satisfies ActivityVerbCatalogItemVM[],
    [snapshot.verbCatalog],
  );

  const upsertRule = React.useCallback(
    async (input: {
      eventType: string;
      actorProfileId?: string | null;
      isEnabled: boolean;
    }) => {
      setIsSaving(true);
      try {
        const response = await fetch('/api/admin/activity/suppression', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orgId,
            eventType: input.eventType,
            actorProfileId: input.actorProfileId ?? null,
            isEnabled: input.isEnabled,
          }),
        });
        const payload = (await response.json()) as {
          success?: boolean;
          message?: string;
        };
        if (!response.ok || !payload.success) {
          throw new Error(payload.message ?? 'Failed to update activity control.');
        }
        await loadSnapshot();
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : 'Failed to update activity control.',
        );
      } finally {
        setIsSaving(false);
      }
    },
    [loadSnapshot, orgId],
  );

  const deleteRule = React.useCallback(
    async (input: { eventType: string; actorProfileId?: string | null }) => {
      setIsSaving(true);
      try {
        const response = await fetch('/api/admin/activity/suppression', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orgId,
            eventType: input.eventType,
            actorProfileId: input.actorProfileId ?? null,
          }),
        });
        const payload = (await response.json()) as {
          success?: boolean;
          message?: string;
        };
        if (!response.ok || !payload.success) {
          throw new Error(payload.message ?? 'Failed to remove activity control.');
        }
        await loadSnapshot();
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : 'Failed to remove activity control.',
        );
      } finally {
        setIsSaving(false);
      }
    },
    [loadSnapshot, orgId],
  );

  const [addingOverride, setAddingOverride] = React.useState(false);

  if (isLoading) {
    return (
      <div role="status" aria-busy="true">
        <span className="sr-only">Loading activity controls…</span>
        <AdminListSkeleton rows={6} columns={3} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <AdminEditorPanel
        title="Activity verbs"
        description="Turn activity events on or off for the whole organization. Custom verbs from integrations are shown read-only."
      >
        <AdminTableCard
          loading={isSaving}
          loadingLabel="Saving activity controls"
          toolbar={
            <InputGroup className="lg:max-w-sm">
              <InputGroupAddon>
                <Search className="size-4" />
              </InputGroupAddon>
              <InputGroupInput
                aria-label="Search event type"
                placeholder="Search event type"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </InputGroup>
          }
        >
          {filteredVerbCatalog.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-muted-foreground">
              No verbs match the filter.
            </p>
          ) : (
            <Table className={ADMIN_TABLE_CLASS} aria-label="Activity verbs">
              <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
                <TableRow>
                  <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>
                    Event type
                  </TableHead>
                  <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Kind</TableHead>
                  <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pr-6 text-right')}>
                    Enabled
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredVerbCatalog.map((verb) => {
                  const enabled = isEffectiveEnabled(verb.eventType, snapshot.orgRules);
                  return (
                    <TableRow key={verb.eventType} className={ADMIN_TABLE_ROW_CLASS}>
                      <TableCell className="py-3 pl-6 font-mono text-xs">
                        {verb.eventType}
                      </TableCell>
                      <TableCell>
                        {verb.isKnown ? (
                          <Badge variant="secondary">Built in</Badge>
                        ) : (
                          <Badge variant="outline">Custom (read-only)</Badge>
                        )}
                      </TableCell>
                      <TableCell className="pr-6 text-right">
                        <Switch
                          aria-label={`${verb.eventType} enabled`}
                          checked={enabled}
                          disabled={isSaving || verb.isReadOnly}
                          onCheckedChange={(nextValue) =>
                            void upsertRule({
                              eventType: verb.eventType,
                              actorProfileId: null,
                              isEnabled: nextValue,
                            })
                          }
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </AdminTableCard>
      </AdminEditorPanel>

      <AdminEditorPanel
        title="Actor overrides"
        description="Turn one verb on or off for one person, whatever the organization setting."
        actions={
          <Button size="sm" onClick={() => setAddingOverride(true)} disabled={isSaving}>
            <Plus className="size-4" aria-hidden />
            Add override
          </Button>
        }
      >
        {snapshot.actorRules.length === 0 ? (
          <AdminEmptyState
            title="No overrides yet"
            description="Everyone follows the organization’s verb settings."
          />
        ) : (
          <AdminTableCard>
            <Table className={ADMIN_TABLE_CLASS} aria-label="Actor overrides">
              <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
                <TableRow>
                  <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>
                    Actor
                  </TableHead>
                  <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Event type</TableHead>
                  <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Enabled</TableHead>
                  <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pr-6 text-right')}>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {snapshot.actorRules.map((rule) => {
                  const actor = rule.actorProfileId
                    ? (profileNameById.get(rule.actorProfileId) ?? 'Unknown')
                    : 'Unknown';
                  return (
                    <TableRow key={rule.id} className={ADMIN_TABLE_ROW_CLASS}>
                      <TableCell className="py-3 pl-6 font-medium">{actor}</TableCell>
                      <TableCell className="font-mono text-xs">
                        {rule.eventType}
                      </TableCell>
                      <TableCell>
                        <Switch
                          aria-label={`${rule.eventType} enabled for ${actor}`}
                          checked={rule.isEnabled}
                          disabled={isSaving}
                          onCheckedChange={(nextValue) =>
                            void upsertRule({
                              eventType: rule.eventType,
                              actorProfileId: rule.actorProfileId ?? null,
                              isEnabled: nextValue,
                            })
                          }
                        />
                      </TableCell>
                      <TableCell className="pr-6 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={isSaving}
                          aria-label={`Remove the ${rule.eventType} override for ${actor}`}
                          onClick={() =>
                            void deleteRule({
                              eventType: rule.eventType,
                              actorProfileId: rule.actorProfileId ?? null,
                            })
                          }
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </AdminTableCard>
        )}
      </AdminEditorPanel>

      {addingOverride && (
        <Dialog
          open
          onOpenChange={(open) => !open && !isSaving && setAddingOverride(false)}
        >
          <DialogContent className="sm:max-w-md">
            <form
              className="space-y-4"
              aria-label="Add override"
              onSubmit={async (event) => {
                event.preventDefault();
                await upsertRule({
                  eventType: newActorEventType,
                  actorProfileId: newActorProfileId,
                  isEnabled: newActorEnabled,
                });
                setAddingOverride(false);
              }}
            >
              <DialogHeader>
                <DialogTitle>Add override</DialogTitle>
                <DialogDescription>
                  This person’s setting wins over the organization’s for this verb.
                </DialogDescription>
              </DialogHeader>
              <AdminField id="override-actor" label="Person">
                <Select value={newActorProfileId} onValueChange={setNewActorProfileId}>
                  <SelectTrigger id="override-actor" className="w-full">
                    <SelectValue placeholder="Choose a person" />
                  </SelectTrigger>
                  <SelectContent>
                    {sortByDisplayName(snapshot.profiles).map((profile) => (
                      <SelectItem key={profile.profileId} value={profile.profileId}>
                        {profile.displayName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </AdminField>
              <AdminField id="override-event-type" label="Event type">
                <Select value={newActorEventType} onValueChange={setNewActorEventType}>
                  <SelectTrigger id="override-event-type" className="w-full">
                    <SelectValue placeholder="Choose an event type" />
                  </SelectTrigger>
                  <SelectContent>
                    {knownVerbOptions.map((verb) => (
                      <SelectItem key={verb.eventType} value={verb.eventType}>
                        {verb.eventType}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </AdminField>
              <AdminSwitchField
                id="override-enabled"
                label="Enabled for this person"
                description={
                  newActorEnabled
                    ? 'They will see this activity.'
                    : 'They won’t see this activity.'
                }
              >
                <Switch
                  id="override-enabled"
                  checked={newActorEnabled}
                  onCheckedChange={setNewActorEnabled}
                  disabled={isSaving}
                />
              </AdminSwitchField>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setAddingOverride(false)}
                  disabled={isSaving}
                >
                  Cancel
                </Button>
                <AdminSubmitButton
                  pending={isSaving}
                  disabled={!newActorProfileId || !newActorEventType}
                >
                  Save override
                </AdminSubmitButton>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
