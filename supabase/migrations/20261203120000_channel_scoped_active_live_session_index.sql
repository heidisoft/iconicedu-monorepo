-- Two classrooms whose scheduled occurrences start at the same instant used to
-- share a session scope key ("occurrence:<startAt>"). Because the active-session
-- unique index was keyed only on (org_id, session_scope_key), the second
-- classroom's Join either reused the first classroom's live session or failed
-- to insert and fell back to it, so both classes received the same meeting URL.
--
-- Scope keys are now channel-scoped in application code, and the uniqueness
-- guarantee is narrowed to one active session per (org, channel, scope).
drop index if exists public.channel_live_sessions_active_scope_idx;

create unique index if not exists channel_live_sessions_active_scope_idx
  on public.channel_live_sessions (org_id, channel_id, session_scope_key)
  where deleted_at is null and status in ('starting', 'live');
