-- Removed people can be let back in, guest names age out in personal rooms too, the assistant's daily caps are taken before a
-- question is asked, and indexes for look-ups by person and by date.
GRANT DELETE ON meeting_bans, meeting_guest_bans, guest_sessions TO davra_app;

-- Takes one request and its highest cost from the day's caps. False when the day is used up.
CREATE FUNCTION assistant_usage_reserve(p_day date, p_max_requests integer, p_max_cost bigint, p_cost bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO assistant_usage_daily (day) VALUES (p_day) ON CONFLICT (day) DO NOTHING;
  UPDATE assistant_usage_daily u SET llm_requests = u.llm_requests + 1, cost_micro_usd = u.cost_micro_usd + greatest(p_cost, 0)
   WHERE u.day = p_day AND u.llm_requests < p_max_requests AND u.cost_micro_usd < p_max_cost;
  RETURN FOUND;
END $$;

-- What the answer really used (the cost as the difference to what was taken; -1 request when there was no answer).
CREATE FUNCTION assistant_usage_settle(p_day date, p_requests integer, p_input bigint, p_output bigint, p_cost bigint) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE assistant_usage_daily u
     SET llm_requests = greatest(u.llm_requests + p_requests, 0), input_tokens = u.input_tokens + greatest(p_input, 0),
         output_tokens = u.output_tokens + greatest(p_output, 0), cost_micro_usd = greatest(u.cost_micro_usd + p_cost, 0)
   WHERE u.day = p_day
$$;
REVOKE ALL ON FUNCTION assistant_usage_reserve(date, integer, bigint, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION assistant_usage_settle(date, integer, bigint, bigint, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION assistant_usage_reserve(date, integer, bigint, bigint) TO davra_app;
GRANT EXECUTE ON FUNCTION assistant_usage_settle(date, integer, bigint, bigint, bigint) TO davra_app;

CREATE INDEX meetings_host_idx ON meetings (host_user_id, created_at DESC);
CREATE INDEX meetings_scheduled_idx ON meetings (org_id, scheduled_at) WHERE scheduled_at IS NOT NULL;
CREATE INDEX meeting_access_user_idx ON meeting_access (user_id);
CREATE INDEX meeting_cohosts_user_idx ON meeting_cohosts (user_id);
CREATE INDEX join_requests_user_idx ON join_requests (user_id);
CREATE INDEX meeting_files_uploader_idx ON meeting_files (uploader_id);
CREATE INDEX meeting_files_created_idx ON meeting_files (org_id, created_at);
CREATE INDEX recordings_starter_idx ON recordings (started_by);
CREATE INDEX guest_sessions_created_idx ON guest_sessions (org_id, created_at);
CREATE INDEX meeting_sessions_ended_idx ON meeting_sessions (org_id, ended_at) WHERE ended_at IS NOT NULL;
