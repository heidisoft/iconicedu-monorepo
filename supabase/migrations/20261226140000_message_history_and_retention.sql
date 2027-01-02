-- What people wrote stays checkable for a while, then is erased (ADR-028 §5).
--
-- * An edit keeps the earlier text in message_revisions, written by a trigger so no code
--   path can skip it. Only the API reads it, for an audit.
-- * A deleted message already keeps its content, which nobody can read. It stays until the
--   organization's retention period ends: 30 days unless Settings → Messaging says otherwise.
-- * purge_deleted_message_content() then erases both. Files are removed by the API, which
--   works through storage_purge_queue, because deleting a storage row leaves the file.

create table public.message_revisions (
  id uuid primary key default public.uuid_generate_v7(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  message_id uuid not null references public.messages(id) on delete cascade,
  -- What the message said before the edit.
  payload jsonb not null,
  edited_by uuid,
  created_at timestamptz not null default now()
);
create index message_revisions_message_idx
  on public.message_revisions (message_id, created_at);
create index message_revisions_created_idx on public.message_revisions (created_at);
alter table public.message_revisions enable row level security;
-- The API may read it and nobody may write it: rows come from the trigger below.
revoke all on public.message_revisions from public, anon, authenticated, service_role;
grant select on public.message_revisions to service_role;

create or replace function public.keep_message_revision()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.message_revisions (org_id, message_id, payload, edited_by)
  values (old.org_id, old.message_id, old.payload, new.updated_by);
  return null;
end;
$$;
revoke all on function public.keep_message_revision() from public, anon, authenticated;

create trigger keep_message_revision
  after update of payload on public.message_text
  for each row when (old.payload is distinct from new.payload)
  execute function public.keep_message_revision();

alter table public.messages add column content_purged_at timestamptz;
comment on column public.messages.content_purged_at is
  'When a deleted message''s content was erased for good.';
create index messages_purge_due_idx on public.messages (deleted_at)
  where deleted_at is not null and content_purged_at is null;

create table public.storage_purge_queue (
  id bigint generated always as identity primary key,
  bucket_id text not null,
  path text not null,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  unique (bucket_id, path)
);
alter table public.storage_purge_queue enable row level security;
revoke all on public.storage_purge_queue from public, anon, authenticated;
grant select, update, delete on public.storage_purge_queue to service_role;

create or replace function public.deleted_message_retention_days(_org_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select case
      when policies #>> '{messaging,deletedMessageRetentionDays}' ~ '^[0-9]{1,3}$'
        then greatest((policies #>> '{messaging,deletedMessageRetentionDays}')::integer, 1)
    end
    from public.org_member_policies
    where org_id = _org_id
  ), 30);
$$;
revoke all on function public.deleted_message_retention_days(uuid)
  from public, anon, authenticated;

create or replace function public.purge_deleted_message_content(
  p_batch_size integer default 500,
  p_max_batches integer default 40
)
returns jsonb
language plpgsql
security definer
set search_path = public
set lock_timeout = '5s'
as $$
declare
  v_batch integer := least(greatest(coalesce(p_batch_size, 500), 1), 5000);
  v_max integer := least(greatest(coalesce(p_max_batches, 40), 1), 200);
  v_ids uuid[];
  v_table text;
  v_messages bigint := 0;
  v_revisions bigint := 0;
begin
  for i in 1..v_max loop
    select array_agg(due.id) into v_ids
      from (
        select m.id
          from public.orgs o
          cross join lateral (
            select id from public.messages
             where org_id = o.id
               and deleted_at < now()
                 - make_interval(days => public.deleted_message_retention_days(o.id))
               and content_purged_at is null
             limit v_batch
               for update skip locked
          ) m
         limit v_batch
      ) due;
    exit when v_ids is null;

    -- A file is only erased when no other message still uses it.
    insert into public.storage_purge_queue (bucket_id, path)
    select 'channel-files', f.path
      from (
        select url as path from public.channel_files where message_id = any(v_ids)
        union
        select url from public.channel_media where message_id = any(v_ids)
        union
        select coalesce(payload ->> 'storagePath', payload ->> 'url')
          from public.message_audio_recording where message_id = any(v_ids)
      ) f
     where f.path is not null
       and f.path !~* '^https?://'
       and not exists (
         select 1 from public.channel_files x
          where x.url = f.path and x.message_id <> all(v_ids))
       and not exists (
         select 1 from public.channel_media x
          where x.url = f.path and x.message_id <> all(v_ids))
    on conflict do nothing;

    foreach v_table in array array[
      'channel_files', 'channel_media',
      'message_text', 'message_image', 'message_file', 'message_audio_recording',
      'message_link_preview', 'message_design_file_update', 'message_payment_reminder',
      'message_event_reminder', 'message_feedback_request', 'message_lesson_assignment',
      'message_progress_update', 'message_session_booking', 'message_session_complete',
      'message_session_summary', 'message_homework_submission',
      'message_live_session_started', 'message_reactions', 'message_reaction_counts',
      'message_revisions'
    ] loop
      execute format('delete from public.%I where message_id = any($1)', v_table) using v_ids;
    end loop;
    -- A thread keeps a copy of the start of its first message.
    update public.threads set snippet = null
     where parent_message_id = any(v_ids) and snippet is not null;
    update public.messages set content_purged_at = now() where id = any(v_ids);
    v_messages := v_messages + cardinality(v_ids);
  end loop;

  -- Earlier versions of messages that are still there.
  delete from public.message_revisions r
   where r.created_at < now() - interval '1 day'
     and r.created_at < now()
       - make_interval(days => public.deleted_message_retention_days(r.org_id));
  get diagnostics v_revisions = row_count;

  return jsonb_build_object('messages', v_messages, 'revisions', v_revisions);
end;
$$;
revoke all on function public.purge_deleted_message_content(integer, integer)
  from public, anon, authenticated;

do $do$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'deleted-message-retention',
      '43 3 * * *',
      'select public.purge_deleted_message_content();'
    );
  end if;
end
$do$;
