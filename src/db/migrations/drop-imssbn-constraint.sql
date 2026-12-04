-- Run once against existing DBs (Neon prod) before/alongside code deploy.
-- Safe to run multiple times where supported.

ALTER TABLE registrations ALTER COLUMN imssbn DROP NOT NULL;
DROP INDEX IF EXISTS registrations_imssbn_key;
