-- Urgent announcements and "I've read this" (ADR-028 §8, TASK-026).
--
-- is_urgent             notifies members who muted the channel, through the channels
--                       they kept on (or the usual ones when they turned all off).
-- asks_acknowledgement  shows an "I've read this" button; the poster sees who pressed it.
--
-- Both are for announcements only, posted by people who may announce. The API checks
-- who; the trigger below keeps them out of every other kind of conversation.

alter table public.messages
  add column is_urgent boolean not null default false,
  add column asks_acknowledgement boolean not null default false;
alter table public.scheduled_messages
  add column is_urgent boolean not null default false,
  add column asks_acknowledgement boolean not null default false;

create or replace function public.guard_announcement_notice()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if (new.is_urgent or new.asks_acknowledgement) and (
       new.thread_parent_id is not null
       or not exists (select 1 from public.channels c
                       where c.id = new.channel_id and c.kind = 'channel'
                         and c.purpose = 'announcements')
     ) then
    raise exception 'Only an announcement can be urgent or ask people to confirm they read it'
      using errcode = '22023';
  end if;
  return new;
end;
$$;

create trigger messages_guard_announcement_notice
  before insert or update of is_urgent, asks_acknowledgement, channel_id on public.messages
  for each row execute function public.guard_announcement_notice();
create trigger scheduled_messages_guard_announcement_notice
  before insert or update of is_urgent, asks_acknowledgement, channel_id on public.scheduled_messages
  for each row execute function public.guard_announcement_notice();

create table public.message_acknowledgements (
  org_id uuid not null references public.orgs (id) on delete cascade,
  message_id uuid not null references public.messages (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  acknowledged_at timestamptz not null default now(),
  primary key (message_id, profile_id)
);
comment on table public.message_acknowledgements is
  'Who pressed "I''ve read this" on an announcement. Written and read by the API only.';
create index message_acknowledgements_org_idx on public.message_acknowledgements (org_id);
create index message_acknowledgements_profile_idx on public.message_acknowledgements (profile_id);

alter table public.message_acknowledgements enable row level security;
revoke all on public.message_acknowledgements from anon, authenticated;
grant select, insert, delete on public.message_acknowledgements to service_role;
