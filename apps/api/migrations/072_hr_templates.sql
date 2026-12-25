-- HR orders are composed from the organisation's own templates (owner request 2026-12-25).

-- 1. A template is plain text with places in braces ({F.I.SH.}, {Lavozim}) that are filled when an order is written.
-- An order keeps its own final text: changing or deleting a template never touches the orders made from it.
CREATE TABLE hr_order_templates (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('hire', 'dismiss', 'transfer', 'leave', 'trip', 'reward', 'reprimand', 'other')),
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  body       text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 20000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, org_id)
);
CREATE UNIQUE INDEX hr_order_templates_name_uq ON hr_order_templates (org_id, lower(name));

ALTER TABLE hr_order_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE hr_order_templates FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON hr_order_templates
  USING (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org', true), '')::uuid);
GRANT SELECT, INSERT, DELETE ON hr_order_templates TO davra_app;
GRANT UPDATE (kind, name, body, updated_at) ON hr_order_templates TO davra_app;

-- 2. What stands at the head and the foot of an order, and which documents the organisation asks of an employee. No row: nothing set yet.
CREATE TABLE hr_settings (
  org_id        uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  full_name     text NOT NULL DEFAULT '' CHECK (char_length(full_name) <= 300),
  city          text NOT NULL DEFAULT '' CHECK (char_length(city) <= 100),
  address       text NOT NULL DEFAULT '' CHECK (char_length(address) <= 300),
  tin           text NOT NULL DEFAULT '' CHECK (char_length(tin) <= 20),
  head_name     text NOT NULL DEFAULT '' CHECK (char_length(head_name) <= 200),
  head_position text NOT NULL DEFAULT '' CHECK (char_length(head_position) <= 200),
  required_docs text[] NOT NULL DEFAULT '{passport,workbook}' CHECK (required_docs <@ ARRAY['passport', 'workbook', 'diploma', 'military', 'medical086', 'photo', 'pinfl', 'application', 'contract', 'certificate', 'signedOrder', 'other']),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE hr_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE hr_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON hr_settings
  USING (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org', true), '')::uuid);
GRANT SELECT, INSERT ON hr_settings TO davra_app;
GRANT UPDATE (full_name, city, address, tin, head_name, head_position, required_docs, updated_at) ON hr_settings TO davra_app;

-- 3. An order has a title of its own and remembers its template while that exists; its text may be as long as a template's.
ALTER TABLE hr_orders ADD COLUMN title text NOT NULL DEFAULT '' CHECK (char_length(title) <= 200);
ALTER TABLE hr_orders ADD COLUMN template_id uuid;
ALTER TABLE hr_orders ADD CONSTRAINT hr_orders_template_fk FOREIGN KEY (template_id, org_id) REFERENCES hr_order_templates (id, org_id) ON DELETE SET NULL (template_id);
CREATE INDEX hr_orders_template_idx ON hr_orders (template_id) WHERE template_id IS NOT NULL;
ALTER TABLE hr_orders DROP CONSTRAINT hr_orders_body_check;
ALTER TABLE hr_orders ADD CONSTRAINT hr_orders_body_check CHECK (char_length(body) <= 20000);
-- A title can name the person: erasing them blanks it with the text.
GRANT UPDATE (title) ON hr_orders TO davra_app;
