-- Finished invitations keep an email address: the API deletes them 30 days after they ended (see docs/privacy-data-inventory.md).
GRANT DELETE ON org_invitations TO davra_app;
