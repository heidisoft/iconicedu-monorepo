'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Archive, Plus } from 'lucide-react';
import {
  STAFF_TEAM_KIND_DETAILS,
  SUPPORT_CATEGORY_DETAILS,
  SUPPORT_KEPT_TO_TEAM_BY_DEFAULT,
  type StaffTeamVM,
  type StaffTeamsResponse,
  type SupportCategoryRouteVM,
} from '@iconicedu/shared-types';
import {
  Badge,
  Button,
  DropdownMenuItem,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';

import { AdminEditorCard } from '@iconicedu/web/components/admin/admin-editor-tabs';
import { AdminFilterBar } from '@iconicedu/web/components/admin/admin-filter-bar';
import {
  AdminFormStatus,
  AdminNativeSelect,
} from '@iconicedu/web/components/admin/admin-form';
import { AdminPageHeading } from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminRowActions } from '@iconicedu/web/components/admin/admin-row-actions';
import { AdminTableRowsSkeleton } from '@iconicedu/web/components/admin/admin-skeletons';
import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
  ADMIN_TABLE_ROW_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import { AdminTableCard } from '@iconicedu/web/components/admin/admin-table-card';
import { DefaultFamilyLeadSetting } from '@iconicedu/web/components/admin/default-family-lead-setting';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { staffTeamsApi } from '@iconicedu/web/lib/api/staff-teams';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { ArchiveTeamDialog } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/teams/team-shared';
import {
  errorText,
  lookAfterSummary,
  newTeamHref,
  teamHref,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/teams/team-format';

type Load =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; data: StaffTeamsResponse };

const COLUMNS = 4;
/** Members named in a row before the rest are counted. */
const MEMBERS_SHOWN = 3;

/**
 * Which team answers each kind of support question (ADR-036 §9). Without one, a
 * question goes to the family's own staff, or a tutor's home team.
 */
function SupportRouting({
  orgId,
  data,
  onSaved,
}: {
  orgId: string;
  data: StaffTeamsResponse;
  onSaved: () => Promise<void>;
}) {
  const api = React.useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const [routes, setRoutes] = React.useState<SupportCategoryRouteVM[]>(data.routing);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const ids = React.useId();
  React.useEffect(() => setRoutes(data.routing), [data.routing]);
  const changed = routes.some(
    (route, index) =>
      route.teamId !== (data.routing[index]?.teamId ?? null) ||
      route.keptToTeam !== (data.routing[index]?.keptToTeam ?? false),
  );
  const teamName = (teamId: string | null) =>
    data.teams.find((team) => team.id === teamId)?.name ?? 'Their own staff';

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await staffTeamsApi.saveRouting(api, { orgId, routes });
      toast.success('Support routing saved');
      await onSaved();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdminEditorCard
      title="Support routing"
      description="Send a kind of support question to a specialist team, such as payments to a billing team. Its members who answer support follow the question and nobody is picked as owner; whoever owned it until then follows it too. Kept to the team, only its members, owners and the person asking see it. Confidential questions always go to the people trusted with them."
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {routes.map((route, index) => {
          const id = `${ids}-${route.category}`;
          const label = SUPPORT_CATEGORY_DETAILS[route.category].label;
          return (
            <div key={route.category} className="space-y-1">
              {data.canAssign ? (
                <>
                  <label htmlFor={id} className="text-sm font-medium">
                    {label}
                  </label>
                  <AdminNativeSelect
                    id={id}
                    value={route.teamId ?? ''}
                    disabled={busy}
                    onChange={(event) =>
                      setRoutes(
                        routes.map((other, at) =>
                          at === index
                            ? {
                                ...other,
                                teamId: event.target.value || null,
                                // Billing and Tutor pay start kept to their team (ADR-037 §6).
                                keptToTeam: event.target.value
                                  ? other.teamId
                                    ? other.keptToTeam
                                    : SUPPORT_KEPT_TO_TEAM_BY_DEFAULT.includes(
                                        other.category,
                                      )
                                  : false,
                              }
                            : other,
                        ),
                      )
                    }
                  >
                    <option value="">Their own staff</option>
                    {data.teams.map((team) => (
                      <option key={team.id} value={team.id}>
                        {team.name}
                      </option>
                    ))}
                  </AdminNativeSelect>
                  {route.teamId ? (
                    <label className="flex items-center gap-2 text-sm text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={route.keptToTeam}
                        disabled={busy}
                        onChange={(event) =>
                          setRoutes(
                            routes.map((other, at) =>
                              at === index
                                ? { ...other, keptToTeam: event.target.checked }
                                : other,
                            ),
                          )
                        }
                      />
                      Keep to this team
                    </label>
                  ) : null}
                </>
              ) : (
                <>
                  <p className="text-sm font-medium">{label}</p>
                  <p className="text-sm text-muted-foreground">
                    {teamName(route.teamId)}
                    {route.teamId && route.keptToTeam ? ' · kept to the team' : ''}
                  </p>
                </>
              )}
            </div>
          );
        })}
      </div>
      {data.canAssign ? (
        <div className="mt-4 flex items-center justify-end gap-3">
          <AdminFormStatus error={error} />
          <Button size="sm" disabled={!changed || busy} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save routing'}
          </Button>
        </div>
      ) : null}
    </AdminEditorCard>
  );
}

const NEWCOMERS = {
  families: {
    title: 'New families',
    description:
      'Put every new family on a team as soon as it is made, so its first booking’s classroom joins the team too. Unless you chose a lead for new families, the team member who leads the fewest families (and can answer support, and isn’t away) becomes its lead, so the parent has someone from the start. Families made before keep their teams and leads, and a family taken off the team by hand stays off.',
    label: 'Team for new families',
    chosenOf: (data: StaffTeamsResponse) => data.newFamilyTeamId,
    save: staffTeamsApi.saveNewFamilyTeam,
  },
  tutors: {
    title: 'New tutors',
    description:
      'Put every new tutor on a team as soon as they sign up, so their questions reach someone and their first booking’s classroom joins the team too. Tutors who signed up before keep their teams, and a tutor taken off the team by hand stays off.',
    label: 'Team for new tutors',
    chosenOf: (data: StaffTeamsResponse) => data.newTutorTeamId,
    save: staffTeamsApi.saveNewTutorTeam,
  },
} as const;

/**
 * The team every new family (ADR-036 §11) or new tutor (§13) joins as its home team, so
 * its first booking's classroom joins the team too. Those made before keep their teams.
 */
function NewcomerTeam({
  who,
  orgId,
  data,
  onSaved,
}: {
  who: keyof typeof NEWCOMERS;
  orgId: string;
  data: StaffTeamsResponse;
  onSaved: () => Promise<void>;
}) {
  const copy = NEWCOMERS[who];
  const saved = copy.chosenOf(data);
  const api = React.useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const [teamId, setTeamId] = React.useState<string | null>(saved);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const id = React.useId();
  React.useEffect(() => setTeamId(saved), [saved]);
  const chosen = data.teams.find((team) => team.id === saved)?.name;
  const people = who === 'families' ? 'New families' : 'New tutors';

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await copy.save(api, { orgId, teamId });
      toast.success(teamId ? `${people} will join this team` : `${people} join no team`);
      await onSaved();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdminEditorCard title={copy.title} description={copy.description}>
      {data.canAssign ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1 space-y-1 sm:max-w-sm">
            <label htmlFor={id} className="text-sm font-medium">
              {copy.label}
            </label>
            <AdminNativeSelect
              id={id}
              value={teamId ?? ''}
              disabled={busy}
              onChange={(event) => setTeamId(event.target.value || null)}
            >
              <option value="">No team</option>
              {data.teams.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
            </AdminNativeSelect>
          </div>
          <div className="flex items-center gap-3">
            <AdminFormStatus error={error} />
            <Button
              size="sm"
              disabled={teamId === saved || busy}
              onClick={() => void save()}
            >
              {busy ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {chosen ? `${people} join ${chosen}.` : `${people} join no team.`}
        </p>
      )}
    </AdminEditorCard>
  );
}

/** The organization's teams, routing and newcomer teams, as every Teams sub-page reads them. */
function useStaffTeams(orgId: string) {
  const api = React.useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const [load, setLoad] = React.useState<Load>({ kind: 'loading' });

  const refresh = React.useCallback(
    async (isCurrent: () => boolean = () => true) => {
      try {
        const data = await staffTeamsApi.list(api, orgId);
        if (isCurrent()) setLoad({ kind: 'ready', data });
      } catch (error) {
        if (isCurrent()) setLoad({ kind: 'error', message: errorText(error) });
      }
    },
    [api, orgId],
  );

  React.useEffect(() => {
    let live = true;
    void refresh(() => live);
    return () => {
      live = false;
    };
  }, [refresh]);

  return { api, load, refresh };
}

/** A sub-page's body once the teams have loaded, or why they haven't. */
function WhenLoaded({
  load,
  children,
}: {
  load: Load;
  children: (data: StaffTeamsResponse) => React.ReactNode;
}) {
  if (load.kind === 'error') {
    return (
      <AdminEditorCard>
        <p role="alert" className="text-sm text-destructive">
          {load.message}
        </p>
      </AdminEditorCard>
    );
  }
  if (load.kind === 'loading') {
    return (
      <AdminEditorCard>
        <p className="text-sm text-muted-foreground" aria-busy>
          Loading teams…
        </p>
      </AdminEditorCard>
    );
  }
  return <>{children(load.data)}</>;
}

/**
 * Users → Teams → Support routing (ADR-040 §2): which team answers each kind of support
 * question (ADR-036 §9).
 */
export function SupportRoutingManager({ orgId }: { orgId: string }) {
  const { load, refresh } = useStaffTeams(orgId);
  return (
    <div className="flex flex-col gap-4">
      <AdminPageHeading
        title="Support routing"
        description="Which team answers each kind of support question. Without one, a question goes to the family’s own staff, or a tutor’s home team."
      />
      <WhenLoaded load={load}>
        {(data) => <SupportRouting orgId={orgId} data={data} onSaved={() => refresh()} />}
      </WhenLoaded>
    </div>
  );
}

/**
 * Users → Teams → Newcomers (ADR-040 §2): the team new families and new tutors join
 * (ADR-036 §11, §13), and the lead new families get.
 */
export function NewcomerTeamsManager({ orgId }: { orgId: string }) {
  const { load, refresh } = useStaffTeams(orgId);
  return (
    <div className="flex flex-col gap-4">
      <AdminPageHeading
        title="Newcomers"
        description="Who looks after families and tutors from the moment they join, so each has someone from the start."
      />
      <WhenLoaded load={load}>
        {(data) => (
          <>
            <NewcomerTeam
              who="families"
              orgId={orgId}
              data={data}
              onSaved={() => refresh()}
            />
            <DefaultFamilyLeadSetting orgId={orgId} />
            <NewcomerTeam
              who="tutors"
              orgId={orgId}
              data={data}
              onSaved={() => refresh()}
            />
          </>
        )}
      </WhenLoaded>
    </div>
  );
}

/** Who is on a team: the first few names, then how many more. */
function MemberNames({ team }: { team: StaffTeamVM }) {
  if (!team.members.length) {
    return <span className="text-muted-foreground">Nobody yet</span>;
  }
  const shown = team.members.slice(0, MEMBERS_SHOWN);
  const more = team.members.length - shown.length;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label={`${team.name} members`}>
      {shown.map((member) => (
        <li key={member.profileId}>
          <Badge variant={member.active ? 'secondary' : 'outline'}>
            {member.displayName}
            {member.active ? null : ' (can’t act)'}
          </Badge>
        </li>
      ))}
      {more > 0 ? (
        <li>
          <Badge variant="outline">+{more}</Badge>
        </li>
      ) : null}
    </ul>
  );
}

/**
 * Users → Teams → Teams (ADR-036, ADR-040 §2): named groups of staff that look after
 * classrooms, families and tutors. A classroom or family keeps its own lead; everyone on
 * its teams is also its team. Teams are created and edited on their own pages. Support
 * routing and the newcomer teams have their own sub-pages.
 */
export function StaffTeamsManager({
  orgId,
  orgSlug,
}: {
  orgId: string;
  orgSlug: string;
}) {
  const router = useRouter();
  const { api, load, refresh } = useStaffTeams(orgId);
  const [search, setSearch] = React.useState('');
  const [archiving, setArchiving] = React.useState<StaffTeamVM | null>(null);
  const [busy, setBusy] = React.useState(false);

  const archive = async () => {
    if (!archiving) return;
    setBusy(true);
    try {
      await staffTeamsApi.archive(api, orgId, archiving.id);
      toast.success(`${archiving.name} archived`);
      setArchiving(null);
      await refresh();
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  const data = load.kind === 'ready' ? load.data : null;
  const canManage = data?.canManage ?? false;
  // Someone who only assigns staff still opens a team to change what it looks after.
  const canOpen = canManage || (data?.canAssign ?? false);
  const query = search.trim().toLowerCase();
  const teams = (data?.teams ?? []).filter(
    (team) =>
      !query ||
      team.name.toLowerCase().includes(query) ||
      (team.description ?? '').toLowerCase().includes(query) ||
      team.members.some((member) => member.displayName.toLowerCase().includes(query)),
  );

  return (
    <div className="flex flex-col gap-4">
      <AdminPageHeading
        title="Teams"
        description="Groups of staff who look after classrooms, families and tutors together. Each classroom and family keeps its own lead; everyone on its teams is also its team. A booking adds its classroom to the family’s and the tutor’s teams. Being on a team gives no extra access."
        actions={
          canManage ? (
            <Button asChild size="sm">
              <Link href={newTeamHref(orgSlug)}>
                <Plus className="size-4" aria-hidden />
                New team
              </Link>
            </Button>
          ) : undefined
        }
      />

      <AdminTableCard
        loading={load.kind === 'loading'}
        loadingLabel="Loading teams"
        toolbar={
          <>
            <h2 className="shrink-0 text-sm font-semibold">
              Teams ({data?.teams.length ?? 0})
            </h2>
            <AdminFilterBar
              embedded
              layout="toolbar"
              search={search}
              onSearchChange={setSearch}
              searchPlaceholder="Search teams…"
              onClear={() => setSearch('')}
              canClear={search.length > 0}
            />
          </>
        }
      >
        <Table
          aria-busy={load.kind === 'loading'}
          aria-label="Staff teams"
          className={ADMIN_TABLE_CLASS}
        >
          <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
            <TableRow>
              <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>Team</TableHead>
              <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'hidden md:table-cell')}>
                Members
              </TableHead>
              <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'hidden sm:table-cell')}>
                Looks after
              </TableHead>
              <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pr-6 text-right')}>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {load.kind === 'error' ? (
              <TableRow className="hover:bg-transparent">
                <TableCell
                  colSpan={COLUMNS}
                  role="alert"
                  className="py-10 text-center text-destructive"
                >
                  {load.message}
                </TableCell>
              </TableRow>
            ) : load.kind === 'loading' ? (
              <AdminTableRowsSkeleton columns={COLUMNS} rows={3} label="Loading teams…" />
            ) : teams.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell
                  colSpan={COLUMNS}
                  className="py-10 text-center text-muted-foreground"
                >
                  {query
                    ? 'No teams match.'
                    : canManage
                      ? 'No teams yet. Create one and give it the classrooms, families and tutors it looks after.'
                      : 'No teams yet.'}
                </TableCell>
              </TableRow>
            ) : (
              teams.map((team) => (
                <TableRow
                  key={team.id}
                  className={cn(
                    ADMIN_TABLE_ROW_CLASS,
                    archiving?.id === team.id && busy && 'opacity-50',
                  )}
                >
                  <TableCell className="py-3 pl-6">
                    <div className="min-w-0">
                      {canOpen ? (
                        <Link
                          href={teamHref(orgSlug, team.id)}
                          className="font-medium hover:underline"
                        >
                          {team.name}
                        </Link>
                      ) : (
                        <p className="font-medium">{team.name}</p>
                      )}
                      {team.kind !== 'custom' ? (
                        <Badge variant="outline" className="ml-2 align-middle">
                          {STAFF_TEAM_KIND_DETAILS[team.kind].label}
                        </Badge>
                      ) : null}
                      {team.description ? (
                        <p className="max-w-md truncate text-xs text-muted-foreground">
                          {team.description}
                        </p>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    <MemberNames team={team} />
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground sm:table-cell">
                    <p className="text-sm">{lookAfterSummary(team)}</p>
                    {team.families.length || team.tutors.length ? (
                      <p className="max-w-xs truncate text-xs">
                        {[
                          ...team.families.map((family) => family.name),
                          ...team.tutors.map((tutor) => tutor.displayName),
                        ].join(', ')}
                      </p>
                    ) : null}
                  </TableCell>
                  <TableCell className="pr-6">
                    {canOpen ? (
                      <AdminRowActions
                        name={team.name}
                        editTitle="Edit team"
                        onEdit={() => router.push(teamHref(orgSlug, team.id))}
                        disabled={busy}
                      >
                        {canManage ? (
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => setArchiving(team)}
                          >
                            <Archive className="size-4" />
                            Archive
                          </DropdownMenuItem>
                        ) : null}
                      </AdminRowActions>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </AdminTableCard>

      <ArchiveTeamDialog
        team={archiving}
        busy={busy}
        onCancel={() => setArchiving(null)}
        onConfirm={() => void archive()}
      />
    </div>
  );
}
