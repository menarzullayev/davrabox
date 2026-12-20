-- Employee attendance (HR) module, phase 1: the whole schema, with the admin side built on it first. Employees are either
-- organization members (user_id set) or accountless people (name only, used later by a kiosk). Reference face photos and
-- their embeddings are envelope-encrypted like uploaded files (wrapped_key / kek_id: platform master key or the customer's
-- BYOK key); every check-in keeps an encrypted face crop. Every table: org_id, FORCE row-level security, same tenant policy.

CREATE TABLE attendance_settings (
  org_id               uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  face_required        boolean NOT NULL DEFAULT true,
  -- NULL = keep check-in photos until deleted (no automatic value is chosen yet; the admin sets one).
  photo_retention_days integer CHECK (photo_retention_days BETWEEN 1 AND 3650),
  computer_checkin     boolean NOT NULL DEFAULT false,
  updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE attendance_schedules (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name          text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  -- {"1": {"start": "09:00", "end": "18:00"}, ...}: keys are ISO weekdays 1 (Monday) .. 7; a missing day is a day off.
  -- The shape is validated by the API (zod); the database only guarantees an object.
  weekly        jsonb NOT NULL CHECK (jsonb_typeof(weekly) = 'object'),
  lunch_start   text CHECK (lunch_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  lunch_end     text CHECK (lunch_end ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  grace_minutes integer NOT NULL DEFAULT 0 CHECK (grace_minutes BETWEEN 0 AND 240),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, org_id),
  CHECK ((lunch_start IS NULL) = (lunch_end IS NULL))
);
CREATE UNIQUE INDEX attendance_schedules_org_name_uq ON attendance_schedules (org_id, lower(name));

-- A schedule assigned to a whole department; an employee's own schedule overrides it.
CREATE TABLE attendance_department_schedules (
  org_id        uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  department_id uuid NOT NULL,
  schedule_id   uuid NOT NULL,
  PRIMARY KEY (org_id, department_id),
  FOREIGN KEY (department_id, org_id) REFERENCES departments (id, org_id) ON DELETE CASCADE,
  FOREIGN KEY (schedule_id, org_id) REFERENCES attendance_schedules (id, org_id) ON DELETE CASCADE
);

CREATE TABLE attendance_zones (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  lat        double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng        double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  radius_m   integer NOT NULL CHECK (radius_m BETWEEN 20 AND 5000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, org_id)
);
CREATE UNIQUE INDEX attendance_zones_org_name_uq ON attendance_zones (org_id, lower(name));

CREATE TABLE attendance_absence_types (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  paid       boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, org_id)
);
CREATE UNIQUE INDEX attendance_absence_types_org_name_uq ON attendance_absence_types (org_id, lower(name));

CREATE TABLE attendance_employees (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id        uuid REFERENCES users(id) ON DELETE CASCADE, -- NULL = accountless employee
  display_name   text NOT NULL DEFAULT '' CHECK (char_length(display_name) <= 120),
  department_id  uuid,
  schedule_id    uuid,
  remote_allowed boolean NOT NULL DEFAULT false,
  active         boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, org_id),
  CHECK (user_id IS NOT NULL OR char_length(display_name) >= 1),
  FOREIGN KEY (department_id, org_id) REFERENCES departments (id, org_id) ON DELETE SET NULL (department_id),
  FOREIGN KEY (schedule_id, org_id) REFERENCES attendance_schedules (id, org_id) ON DELETE SET NULL (schedule_id)
);
CREATE UNIQUE INDEX attendance_employees_user_uq ON attendance_employees (org_id, user_id) WHERE user_id IS NOT NULL;
CREATE INDEX attendance_employees_dept_idx ON attendance_employees (org_id, department_id);

CREATE TABLE attendance_photos (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  employee_id           uuid NOT NULL,
  object_key            text NOT NULL,
  wrapped_key           text NOT NULL, -- data key of the image object, wrapped by kek_id's key
  kek_id                text,          -- NULL = platform master key (as meeting_files)
  embedding_enc         bytea NOT NULL, -- 512 float32 values, AES-256-GCM sealed with its own data key
  embedding_wrapped_key text NOT NULL,  -- wrapped by the same key as wrapped_key
  quality               real NOT NULL,
  consent_at            timestamptz NOT NULL,
  consent_by            uuid NOT NULL REFERENCES users(id),
  consent_version       text NOT NULL CHECK (char_length(consent_version) BETWEEN 1 AND 40),
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, org_id),
  FOREIGN KEY (employee_id, org_id) REFERENCES attendance_employees (id, org_id) ON DELETE CASCADE
);
CREATE INDEX attendance_photos_employee_idx ON attendance_photos (org_id, employee_id);
CREATE INDEX attendance_photos_kek_idx ON attendance_photos (org_id, id) WHERE kek_id IS NOT NULL;

CREATE TABLE attendance_checkins (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  employee_id      uuid NOT NULL,
  kind             text NOT NULL CHECK (kind IN ('in', 'out')),
  at               timestamptz NOT NULL DEFAULT now(),
  lat              double precision CHECK (lat BETWEEN -90 AND 90),
  lng              double precision CHECK (lng BETWEEN -180 AND 180),
  accuracy_m       real CHECK (accuracy_m >= 0),
  zone_id          uuid,
  distance_m       real CHECK (distance_m >= 0),
  outside_zone     boolean NOT NULL DEFAULT false,
  face_score       real,
  liveness_ok      boolean,
  crop_object_key  text,
  crop_wrapped_key text,
  crop_kek_id      text,
  device           text CHECK (char_length(device) <= 300),
  client_ip        text CHECK (char_length(client_ip) <= 64),
  status           text NOT NULL DEFAULT 'accepted' CHECK (status IN ('accepted', 'review', 'rejected')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (employee_id, org_id) REFERENCES attendance_employees (id, org_id) ON DELETE CASCADE,
  FOREIGN KEY (zone_id, org_id) REFERENCES attendance_zones (id, org_id) ON DELETE SET NULL (zone_id)
);
CREATE INDEX attendance_checkins_employee_idx ON attendance_checkins (org_id, employee_id, at DESC);
CREATE INDEX attendance_checkins_at_idx ON attendance_checkins (org_id, at DESC);

CREATE TABLE attendance_requests (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  employee_id    uuid NOT NULL,
  type           text NOT NULL CHECK (type IN ('correction', 'absence')),
  absence_type_id uuid,
  from_at        timestamptz NOT NULL,
  to_at          timestamptz NOT NULL,
  reason         text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 1000),
  attachment_key text,
  attachment_wrapped_key text,
  attachment_kek_id text,
  state          text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'approved', 'rejected')),
  decided_by     uuid REFERENCES users(id),
  decided_at     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (to_at >= from_at),
  FOREIGN KEY (employee_id, org_id) REFERENCES attendance_employees (id, org_id) ON DELETE CASCADE,
  FOREIGN KEY (absence_type_id, org_id) REFERENCES attendance_absence_types (id, org_id) ON DELETE SET NULL (absence_type_id)
);
CREATE INDEX attendance_requests_employee_idx ON attendance_requests (org_id, employee_id, state);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['attendance_settings','attendance_schedules','attendance_department_schedules','attendance_zones',
    'attendance_absence_types','attendance_employees','attendance_photos','attendance_checkins','attendance_requests'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_%1$s ON %1$I
      USING      (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
      WITH CHECK (org_id = nullif(current_setting('app.current_org', true), '')::uuid)$p$, t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON attendance_settings TO davra_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON attendance_schedules, attendance_department_schedules, attendance_zones, attendance_absence_types, attendance_employees TO davra_app;
GRANT SELECT, INSERT, DELETE ON attendance_photos TO davra_app;
GRANT UPDATE (consent_at, consent_by, consent_version) ON attendance_photos TO davra_app;
GRANT SELECT, INSERT ON attendance_checkins TO davra_app;
GRANT SELECT, INSERT ON attendance_requests TO davra_app;
GRANT UPDATE (state, decided_by, decided_at) ON attendance_requests TO davra_app;
