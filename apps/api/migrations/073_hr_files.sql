-- The employees' personal details and the documents handed in on hiring (owner request 2026-12-25). Both are sealed with the
-- organisation's key, like attendance photos: the database holds ciphertext, the kinds and the dates.

-- An order can be named together with its organisation (a unique index is enough for a foreign key).
CREATE UNIQUE INDEX IF NOT EXISTS hr_orders_id_org_uq ON hr_orders (id, org_id);

-- 1. The details: one sealed JSON per employee. The position also stands in the open: lists and orders show it.
CREATE TABLE hr_person_details (
  id          uuid PRIMARY KEY, -- the sealed data is bound to it
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL,
  position    text NOT NULL DEFAULT '' CHECK (char_length(position) <= 300),
  data_enc    bytea NOT NULL,
  wrapped_key text NOT NULL,
  kek_id      text, -- NULL = platform master key (as meeting_files)
  version     integer NOT NULL DEFAULT 1,
  updated_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, employee_id),
  FOREIGN KEY (employee_id, org_id) REFERENCES attendance_employees (id, org_id) ON DELETE CASCADE
);
CREATE INDEX hr_person_details_kek_idx ON hr_person_details (org_id, id) WHERE kek_id IS NOT NULL;

-- 2. The documents: the bytes in object storage, the title, the file name and the number sealed in the row.
CREATE TABLE hr_documents (
  id               uuid PRIMARY KEY,
  org_id           uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  employee_id      uuid NOT NULL,
  order_id         uuid,
  kind             text NOT NULL CHECK (kind IN ('passport', 'workbook', 'diploma', 'military', 'medical086', 'photo', 'pinfl', 'application', 'contract', 'certificate', 'signedOrder', 'other')),
  object_key       text NOT NULL,
  wrapped_key      text NOT NULL,  -- data key of the object
  meta_enc         bytea NOT NULL, -- {title, name, number}, bound to '<id>:meta'
  meta_wrapped_key text NOT NULL,  -- wrapped by the same key as wrapped_key
  kek_id           text,
  size_bytes       integer NOT NULL CHECK (size_bytes > 0),
  mime             text NOT NULL,
  issued_on        date,
  expires_on       date,
  created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (employee_id, org_id) REFERENCES attendance_employees (id, org_id) ON DELETE CASCADE,
  FOREIGN KEY (order_id, org_id) REFERENCES hr_orders (id, org_id) ON DELETE SET NULL (order_id)
);
CREATE INDEX hr_documents_employee_idx ON hr_documents (org_id, employee_id);
CREATE INDEX hr_documents_order_idx ON hr_documents (org_id, order_id);
CREATE INDEX hr_documents_kek_idx ON hr_documents (org_id, id) WHERE kek_id IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hr_person_details', 'hr_documents'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING      (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
      WITH CHECK (org_id = nullif(current_setting('app.current_org', true), '')::uuid)$p$, t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, DELETE ON hr_person_details, hr_documents TO davra_app;
GRANT UPDATE (position, data_enc, wrapped_key, kek_id, version, updated_by, updated_at) ON hr_person_details TO davra_app;
GRANT UPDATE (order_id, kind, wrapped_key, meta_enc, meta_wrapped_key, kek_id, issued_on, expires_on) ON hr_documents TO davra_app;

-- 3. The objects of deleted documents. A row can also go without the API (the organisation is deleted, a trial is purged) or the
-- storage can be down at that moment: the key stays here until the hourly job has deleted the object. Ids only, no name.
CREATE TABLE hr_deleted_objects (
  object_key text PRIMARY KEY,
  org_id     uuid NOT NULL, -- no reference: the organisation may be gone
  deleted_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION hr_documents_keep_object_key() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO hr_deleted_objects (object_key, org_id) VALUES (OLD.object_key, OLD.org_id) ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;
CREATE TRIGGER hr_documents_deleted AFTER DELETE ON hr_documents FOR EACH ROW EXECUTE FUNCTION hr_documents_keep_object_key();

-- p_orgs: only these organisations (tests); NULL = all.
CREATE FUNCTION hr_deleted_objects_list(p_orgs uuid[], p_limit integer) RETURNS TABLE (object_key text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT d.object_key FROM hr_deleted_objects d WHERE p_orgs IS NULL OR d.org_id = ANY (p_orgs) ORDER BY d.deleted_at, d.object_key LIMIT p_limit
$$;
CREATE FUNCTION hr_deleted_objects_done(p_keys text[]) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DELETE FROM hr_deleted_objects WHERE object_key = ANY (p_keys)
$$;
REVOKE ALL ON FUNCTION hr_documents_keep_object_key(), hr_deleted_objects_list(uuid[], integer), hr_deleted_objects_done(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION hr_deleted_objects_list(uuid[], integer), hr_deleted_objects_done(text[]) TO davra_app;
