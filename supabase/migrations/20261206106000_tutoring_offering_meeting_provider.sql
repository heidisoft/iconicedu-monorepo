-- Each class offering names the hosted meeting provider its booked classrooms
-- use, so a classroom created from a confirmed booking can be joined without
-- staff adding a link. Only providers that create rooms on demand are allowed:
-- a custom link is per class and cannot be chosen in advance. Offerings
-- published before this column have no provider and are not bookable until
-- staff publish a new one, so code never picks a provider on the tenant's behalf.

alter table public.tutoring_class_offerings
  add column meeting_provider text check (meeting_provider in ('daily', 'zoom')),
  add column meeting_mode text not null default 'video' check (meeting_mode in ('video', 'audio'));
