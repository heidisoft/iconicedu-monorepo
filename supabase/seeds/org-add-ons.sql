-- ADR-040 §8: the local academy has every add-on switched on, so each one can be
-- tried. Switch one off in Admin → Settings → Add-ons to see it hidden.
INSERT INTO public.org_add_ons (org_id, add_on, enabled)
SELECT '6d121c93-6deb-4130-8fb0-fb449999d21b', add_on, true
  FROM unnest(ARRAY['tutor_gifts', 'dedicated_staff', 'assessments',
                    'community_channels', 'parent_referrals', 'lesson_self_service']) AS add_on
    ON CONFLICT (org_id, add_on) DO UPDATE SET enabled = true;
