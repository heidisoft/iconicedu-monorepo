-- Pinning now follows the roles matrix: apps/api lets someone pin when their role has
-- `messages.moderate`, or when they are a tutor in that channel (ADR-013). The old
-- policy let anyone `can_manage_channel` approves (every owner, admin, staff member
-- and tutor, in any channel of the organization) write pins directly with their own
-- token, which would get around that check. apps/api writes pins with the service
-- role, so signed-in users keep read access only.
drop policy if exists "message pins write by channel manager" on public.message_pins;

revoke insert, update, delete on public.message_pins from authenticated;
