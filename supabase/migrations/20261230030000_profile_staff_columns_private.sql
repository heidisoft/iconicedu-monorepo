-- Every signed-in member of an organization can read its profiles (names and avatars are
-- shown across chats), and with them two staff-only columns: notes_internal (staff notes
-- about the person) and lead_source (how they found the academy). Parents and children
-- could read what staff wrote about any family. Neither app reads them; apps/api uses the
-- service role.
--
-- A column revoke has no effect while the table-wide privilege stands, so take the
-- table-wide select, insert and update away and grant every other column back.
-- A column added to profiles later must be granted here too (a forward migration);
-- profile-columns.live.db.spec.ts fails until it is.

do $$
declare
  cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position)
    into cols
    from information_schema.columns
   where table_schema = 'public'
     and table_name = 'profiles'
     and column_name not in ('notes_internal', 'lead_source');

  execute 'revoke select, insert, update on public.profiles from authenticated, anon';
  execute format(
    'grant select (%1$s), insert (%1$s), update (%1$s) on public.profiles to authenticated',
    cols
  );
end
$$;
