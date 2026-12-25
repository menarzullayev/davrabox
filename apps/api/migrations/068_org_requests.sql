-- "Contact us" for an organisation: the public form writes a request, the platform administrator reads it in the console.
-- The table is reachable only through these functions; a request is deleted a year after it was sent.
CREATE TABLE org_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_name text NOT NULL CHECK (char_length(org_name) BETWEEN 2 AND 120),
  person text NOT NULL CHECK (char_length(person) BETWEEN 1 AND 80),
  contact text NOT NULL CHECK (char_length(contact) BETWEEN 5 AND 40),
  employees integer NOT NULL CHECK (employees BETWEEN 1 AND 1000000),
  plan text CHECK (plan IN ('business', 'enterprise')),
  ip_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  handled_at timestamptz
);
CREATE INDEX org_requests_created ON org_requests (created_at DESC);
REVOKE ALL ON org_requests FROM PUBLIC;
REVOKE ALL ON org_requests FROM davra_app;

-- '' when written, else the limit that refused it: 'rate_ip' (per address and hour) or 'daily_cap' (all addresses).
CREATE FUNCTION org_request_add(p_org text, p_person text, p_contact text, p_employees integer, p_plan text, p_ip_hash text, p_ip_per_hour integer, p_daily_cap integer) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('davrabox.org_requests', 0));
  IF (SELECT count(*) FROM org_requests WHERE ip_hash = p_ip_hash AND created_at > now() - interval '1 hour') >= p_ip_per_hour THEN RETURN 'rate_ip'; END IF;
  IF (SELECT count(*) FROM org_requests WHERE created_at > now() - interval '1 day') >= p_daily_cap THEN RETURN 'daily_cap'; END IF;
  INSERT INTO org_requests (org_name, person, contact, employees, plan, ip_hash) VALUES (p_org, p_person, p_contact, p_employees, p_plan, p_ip_hash);
  RETURN '';
END $$;

-- Waiting requests first, each group newest first.
CREATE FUNCTION platform_org_requests(p_limit integer) RETURNS TABLE (id uuid, org_name text, person text, contact text, employees integer, plan text, created_at timestamptz, handled_at timestamptz, waiting bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT r.id, r.org_name, r.person, r.contact, r.employees, r.plan, r.created_at, r.handled_at, count(*) FILTER (WHERE r.handled_at IS NULL) OVER ()
  FROM org_requests r ORDER BY (r.handled_at IS NOT NULL), r.created_at DESC, r.id LIMIT greatest(1, least(p_limit, 500))
$$;

CREATE FUNCTION platform_org_request_handled(p_id uuid, p_handled boolean) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH u AS (UPDATE org_requests SET handled_at = CASE WHEN p_handled THEN COALESCE(handled_at, now()) END WHERE id = p_id RETURNING 1) SELECT EXISTS (SELECT 1 FROM u)
$$;

-- The address hash is only for the hourly limit: blanked after a day. The request itself goes after a year.
CREATE FUNCTION purge_org_requests() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_n integer;
BEGIN
  UPDATE org_requests SET ip_hash = '' WHERE ip_hash <> '' AND created_at < now() - interval '1 day';
  DELETE FROM org_requests WHERE created_at < now() - interval '365 days';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $$;

REVOKE ALL ON FUNCTION org_request_add(text, text, text, integer, text, text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION platform_org_requests(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION platform_org_request_handled(uuid, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION purge_org_requests() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION org_request_add(text, text, text, integer, text, text, integer, integer) TO davra_app;
GRANT EXECUTE ON FUNCTION platform_org_requests(integer) TO davra_app;
GRANT EXECUTE ON FUNCTION platform_org_request_handled(uuid, boolean) TO davra_app;
GRANT EXECUTE ON FUNCTION purge_org_requests() TO davra_app;
