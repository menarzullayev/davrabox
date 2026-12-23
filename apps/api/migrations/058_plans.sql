-- Plans (owner decision 2026-12-23): the platform administrator gives an organisation or a personal account the "max" plan.
-- Its meetings never end by themselves: no time limit, no licence cap on people (the organisation's own setting and the media
-- server's 300 remain), no trial that runs out. It applies at once, also to a meeting that is already running.
-- "standard" is everybody else: the limits stored in org_licenses, exactly as before.
ALTER TABLE org_licenses ADD COLUMN plan text NOT NULL DEFAULT 'standard' CHECK (plan IN ('standard', 'max'));

-- Sets the plan. "max" also ends a trial for good, so the retention job can never delete the account, and lifts an
-- organisation's seat limit; a personal account keeps its single seat. Returns the kind, or nothing for an unknown id.
CREATE FUNCTION platform_set_plan(p_org uuid, p_plan text) RETURNS TABLE (kind text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE v_kind text;
BEGIN
  IF p_plan NOT IN ('standard', 'max') THEN RAISE EXCEPTION 'invalid plan' USING ERRCODE = '22023'; END IF;
  SELECT o.kind INTO v_kind FROM organizations o WHERE o.id = p_org;
  IF v_kind IS NULL THEN RETURN; END IF;
  INSERT INTO org_licenses AS l (org_id, plan) VALUES (p_org, p_plan)
    ON CONFLICT (org_id) DO UPDATE SET
      plan = EXCLUDED.plan,
      trial_ends_at = CASE WHEN EXCLUDED.plan = 'max' THEN NULL ELSE l.trial_ends_at END,
      seats_limit = CASE WHEN EXCLUDED.plan = 'max' AND v_kind = 'organization' THEN NULL ELSE l.seats_limit END;
  RETURN QUERY SELECT v_kind;
END $$;

-- The plan of every organisation, for the console's list.
CREATE FUNCTION platform_plans() RETURNS TABLE (org_id uuid, plan text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT l.org_id, l.plan FROM org_licenses l JOIN organizations o ON o.id = l.org_id WHERE o.kind = 'organization'
$$;

-- Personal accounts with their person, newest first; p_q looks in the name and the email.
CREATE FUNCTION platform_accounts(p_q text, p_limit integer, p_offset integer)
RETURNS TABLE (id uuid, name text, email text, created_at timestamptz, plan text, total bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT o.id, u.display_name, u.email, o.created_at, COALESCE(l.plan, 'standard'), count(*) OVER ()
  FROM organizations o
  JOIN LATERAL (SELECT x.display_name, x.email FROM users x WHERE x.org_id = o.id ORDER BY x.created_at, x.id LIMIT 1) u ON true
  LEFT JOIN org_licenses l ON l.org_id = o.id
  WHERE o.kind = 'personal'
    AND (p_q = '' OR strpos(lower(u.display_name), lower(p_q)) > 0 OR strpos(lower(u.email), lower(p_q)) > 0)
  ORDER BY o.created_at DESC, o.id
  LIMIT greatest(1, least(p_limit, 100)) OFFSET greatest(0, p_offset)
$$;

-- The room watchdog never closes a meeting of the "max" plan.
CREATE OR REPLACE FUNCTION trial_room_limits(p_meeting_ids uuid[]) RETURNS TABLE (meeting_id uuid, org_id uuid, code text, max_minutes integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.id, m.org_id, m.code, l.max_meeting_minutes FROM meetings m JOIN org_licenses l ON l.org_id = m.org_id
   WHERE m.id = ANY (p_meeting_ids) AND l.max_meeting_minutes IS NOT NULL AND l.plan <> 'max'
$$;

REVOKE ALL ON FUNCTION platform_set_plan(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION platform_plans() FROM PUBLIC;
REVOKE ALL ON FUNCTION platform_accounts(text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform_set_plan(uuid, text) TO davra_app;
GRANT EXECUTE ON FUNCTION platform_plans() TO davra_app;
GRANT EXECUTE ON FUNCTION platform_accounts(text, integer, integer) TO davra_app;
