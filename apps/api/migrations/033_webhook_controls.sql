-- Webhook endpoints the admin can pause, edit, test and whose dead letters can be sent again (audit 2, A11).

ALTER TABLE webhook_endpoints ADD COLUMN paused_at timestamptz;
GRANT UPDATE (url, events, paused_at) ON webhook_endpoints TO davra_app;

-- A paused endpoint gets no new events.
CREATE OR REPLACE FUNCTION webhook_enqueue(p_org uuid, p_event_id uuid, p_type text, p_data jsonb) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE v_body text; v_n integer;
BEGIN
  v_body := jsonb_build_object(
    'id', p_event_id,
    'type', p_type,
    'createdAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'data', p_data
  )::text;
  INSERT INTO webhook_deliveries (org_id, endpoint_id, event_id, event_type, body)
    SELECT p_org, e.id, p_event_id, p_type, v_body FROM webhook_endpoints e
     WHERE e.org_id = p_org AND p_type = ANY (e.events) AND e.paused_at IS NULL
    ON CONFLICT (endpoint_id, event_id) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $$;

-- Deliveries already queued for a paused endpoint wait (they are not sent and do not use up attempts) until it resumes.
CREATE OR REPLACE FUNCTION webhook_claim_due(p_limit integer, p_lease_seconds integer)
RETURNS TABLE (id uuid, org_id uuid, endpoint_id uuid, event_id uuid, event_type text, body text, attempts integer,
               url text, secret_blob bytea, secret_wrapped_key text)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH due AS (
    SELECT d.id FROM webhook_deliveries d JOIN webhook_endpoints pe ON pe.id = d.endpoint_id AND pe.paused_at IS NULL
     WHERE d.status = 'pending' AND d.next_attempt_at <= now()
     ORDER BY d.next_attempt_at
     LIMIT greatest(1, least(p_limit, 100))
     FOR UPDATE OF d SKIP LOCKED
  ), upd AS (
    UPDATE webhook_deliveries d
       SET attempts = d.attempts + 1, next_attempt_at = now() + make_interval(secs => greatest(p_lease_seconds, 5))
      FROM due WHERE d.id = due.id
    RETURNING d.id, d.org_id, d.endpoint_id, d.event_id, d.event_type, d.body, d.attempts
  )
  SELECT upd.id, upd.org_id, upd.endpoint_id, upd.event_id, upd.event_type, upd.body, upd.attempts,
         e.url, e.secret_blob, e.secret_wrapped_key
    FROM upd JOIN webhook_endpoints e ON e.id = upd.endpoint_id
$$;

-- Sends a dead letter again: back to pending with a fresh attempt budget. Only the organization's own deliveries.
CREATE FUNCTION webhook_redeliver(p_org uuid, p_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE webhook_deliveries
     SET status = 'pending', attempts = 0, next_attempt_at = now(), last_error = NULL, delivered_at = NULL
   WHERE id = p_id AND org_id = p_org AND status = 'dead';
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION webhook_redeliver(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION webhook_redeliver(uuid, uuid) TO davra_app;
