-- ADR-043 §8: the "all subjects" family price for one tutor goes. Each one is copied to
-- the subjects the tutor teaches or has classes in, so families keep paying the same.
--
-- It applied only where the tutor had no price of their own in the subject, so it is
-- copied for those dates: before the first one, and after one was ended (a family price
-- of 0) until the next. Dates and save times are kept, because a booking is priced with
-- what was saved before it. The old rows stay as history and price nothing.
--
-- Each currency is copied on its own. Where a tutor has a price in one currency and a
-- later "all subjects" price in another, staff should check that subject in Rates.
with teaching as (
  select subject.org_id, qualification.profile_id as tutor_profile_id, subject.id as subject_id
    from public.educator_profile_subjects qualification
    join public.org_subject_catalog subject
      on subject.org_id = qualification.org_id and subject.deleted_at is null
     and subject.subject_key = regexp_replace(regexp_replace(
           lower(btrim(qualification.subject)), '[^a-z0-9]+', '-', 'g'), '(^-+|-+$)', '', 'g')
   where qualification.deleted_at is null
  union
  select org_id, tutor_profile_id, subject_id
    from public.tutoring_pricing_settings where kind = 'tutor_rate'
  union
  select org_id, tutor_profile_id, subject_id from public.tutoring_enrollments
  union
  select change.org_id, change.tutor_profile_id, coalesce(change.subject_id, enrollment.subject_id)
    from public.tutoring_enrollment_changes change
    join public.tutoring_enrollments enrollment
      on enrollment.org_id = change.org_id and enrollment.id = change.enrollment_id
   where change.tutor_profile_id is not null
),
wide as (
  select * from public.tutoring_pricing_settings
   where kind in ('tutor_family_price', 'tutor_margin')
),
-- The tutor's own rule for every grade of a subject on each date it changed.
own as (
  select distinct on (org_id, tutor_profile_id, subject_id, currency, effective_from)
         org_id, tutor_profile_id, subject_id, currency, effective_from, created_at,
         kind = 'tutor_subject_family_price' and amount = 0 as ended
    from public.tutoring_pricing_settings
   where kind in ('tutor_subject_family_price', 'tutor_subject_margin') and grade_id is null
   order by org_id, tutor_profile_id, subject_id, currency, effective_from,
            created_at desc, kind = 'tutor_subject_family_price' desc
),
own_spans as (
  select own.*, lead(effective_from) over (
           partition by org_id, tutor_profile_id, subject_id, currency
           order by effective_from) as until
    from own
),
-- The dates the "all subjects" rule applied in each subject.
gaps as (
  select teaching.org_id, teaching.tutor_profile_id, teaching.subject_id, priced.currency,
         null::date as since, null::timestamptz as ended_at,
         (select min(own.effective_from) from own
           where own.org_id = teaching.org_id
             and own.tutor_profile_id = teaching.tutor_profile_id
             and own.subject_id = teaching.subject_id
             and own.currency = priced.currency) as until
    from teaching
    join (select distinct org_id, tutor_profile_id, currency from wide) priced
      on priced.org_id = teaching.org_id
     and priced.tutor_profile_id = teaching.tutor_profile_id
  union all
  select org_id, tutor_profile_id, subject_id, currency, effective_from, created_at, until
    from own_spans where ended
)
insert into public.tutoring_pricing_settings (
  org_id, subject_id, tutor_profile_id, kind, currency, effective_from, amount, margin_unit,
  created_at)
select gap.org_id, gap.subject_id, gap.tutor_profile_id,
       case wide.kind when 'tutor_margin' then 'tutor_subject_margin'
                      else 'tutor_subject_family_price' end,
       wide.currency, wide.effective_from, wide.amount, wide.margin_unit, wide.created_at
  from gaps gap
  join wide
    on wide.org_id = gap.org_id and wide.tutor_profile_id = gap.tutor_profile_id
   and wide.currency = gap.currency
   and (gap.since is null or wide.effective_from > gap.since)
   and (gap.until is null or wide.effective_from < gap.until)
union all
-- The rule already in force when the tutor's own one ended, from that date.
select gap.org_id, gap.subject_id, gap.tutor_profile_id,
       case current_rule.kind when 'tutor_margin' then 'tutor_subject_margin'
                              else 'tutor_subject_family_price' end,
       gap.currency, gap.since, current_rule.amount, current_rule.margin_unit,
       greatest(current_rule.created_at, gap.ended_at + interval '1 millisecond')
  from gaps gap
  cross join lateral (
    select wide.* from wide
     where wide.org_id = gap.org_id and wide.tutor_profile_id = gap.tutor_profile_id
       and wide.currency = gap.currency and wide.effective_from <= gap.since
     order by wide.effective_from desc, wide.created_at desc,
              wide.kind = 'tutor_family_price' desc
     limit 1
  ) current_rule
 where gap.since is not null
   and not (current_rule.kind = 'tutor_family_price' and current_rule.amount = 0);
