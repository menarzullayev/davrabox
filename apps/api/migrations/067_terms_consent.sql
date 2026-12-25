-- Which text of the terms of use and the privacy notice a person agreed to when the account was opened, and when. Empty for accounts
-- opened before this release and for employees added by an administrator (their organisation is the one that agreed).
ALTER TABLE users
  ADD COLUMN terms_version text CHECK (terms_version ~ '^\d{4}-\d{2}-\d{2}$'),
  ADD COLUMN terms_accepted_at timestamptz;
