-- Community channels (ADR-028 §10). On its own because Postgres can't use a new enum
-- value in the transaction that adds it.
alter type public.channel_purpose add value if not exists 'community';
