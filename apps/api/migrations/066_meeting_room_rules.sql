-- What the room watchdog needs to know about running rooms (owner decisions 2026-12-25): a meeting on the standard plan lasts at
-- most an hour (the application fills in the number when the licence has none), the "max" plan has no limit, and the meetings of a
-- suspended organisation are closed at once. trial_room_limits stays for the release that still runs while this one starts.
CREATE FUNCTION meeting_room_rules(p_meeting_ids uuid[])
RETURNS TABLE (meeting_id uuid, org_id uuid, code text, plan text, max_minutes integer, suspended boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.id, m.org_id, m.code, COALESCE(l.plan, 'standard'), l.max_meeting_minutes, o.suspended_at IS NOT NULL
    FROM meetings m JOIN organizations o ON o.id = m.org_id LEFT JOIN org_licenses l ON l.org_id = m.org_id
   WHERE m.id = ANY (p_meeting_ids)
$$;
REVOKE ALL ON FUNCTION meeting_room_rules(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION meeting_room_rules(uuid[]) TO davra_app;
