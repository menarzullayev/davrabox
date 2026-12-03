-- A newer snapshot of polls/Q&A or of the whiteboard replaces the older one of the same meeting (the app deletes the old rows
-- when it stores the new one), so the table does not grow with every stroke. Tenant isolation is the same row-level policy.
GRANT DELETE ON meeting_history TO davra_app;
