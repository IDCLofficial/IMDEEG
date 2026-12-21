-- Skillup Imo Cohort Portal: registrations table (Neon / Postgres)

CREATE TABLE IF NOT EXISTS registrations (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  -- personal info
  full_name             TEXT NOT NULL,
  phone_number          TEXT NOT NULL,
  email                 TEXT NOT NULL,
  gender                TEXT NOT NULL,
  age_bracket           TEXT NOT NULL,
  marital_status        TEXT,
  state_of_origin       TEXT,
  nin                   CHAR(11) NOT NULL,
  imssbn                TEXT,

  -- location
  local_government      TEXT NOT NULL,
  town                  TEXT NOT NULL,
  ward                  TEXT NOT NULL,
  polling_unit          TEXT,
  residential_address   TEXT,

  -- programme choice
  selected_course       TEXT NOT NULL,
  course_stream         TEXT,
  class_group           TEXT,
  selected_center       TEXT NOT NULL,
  time_frame            TEXT NOT NULL DEFAULT 'Intermediate: 4-12 weeks',

  -- education
  highest_qualification TEXT,
  course_of_study       TEXT,
  institution           TEXT,
  digital_skills        TEXT,
  bank_name             TEXT,
  account_number        TEXT,

  -- next of kin
  nok_name              TEXT,
  nok_phone             TEXT,
  nok_nin               CHAR(11),
  nok_relationship      TEXT,

  -- admin
  status                TEXT NOT NULL DEFAULT 'pending',
  is_active             BOOLEAN NOT NULL DEFAULT TRUE,
  email_confirmed       BOOLEAN NOT NULL DEFAULT FALSE,
  completed_registration BOOLEAN NOT NULL DEFAULT TRUE,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS registrations_nin_key ON registrations (nin);

CREATE INDEX IF NOT EXISTS registrations_course_idx ON registrations (selected_course);

CREATE INDEX IF NOT EXISTS registrations_lga_idx ON registrations (local_government);

CREATE INDEX IF NOT EXISTS registrations_created_idx ON registrations (created_at DESC);

ALTER TABLE registrations
ADD COLUMN IF NOT EXISTS has_disability TEXT,
ADD COLUMN IF NOT EXISTS disability_type TEXT,
ADD COLUMN IF NOT EXISTS bank_name TEXT,
ADD COLUMN IF NOT EXISTS account_number TEXT,
ADD COLUMN IF NOT EXISTS polling_unit TEXT,
ADD COLUMN IF NOT EXISTS email_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
ADD COLUMN IF NOT EXISTS completed_registration BOOLEAN NOT NULL DEFAULT TRUE,
ADD COLUMN IF NOT EXISTS cohort5_next_steps_email_sent_at TIMESTAMPTZ,
ADD COLUMN IF NOT EXISTS course_stream TEXT,
ADD COLUMN IF NOT EXISTS class_group TEXT;

ALTER TABLE registrations ALTER COLUMN completed_registration SET DEFAULT TRUE;

ALTER TABLE registrations DROP CONSTRAINT IF EXISTS registrations_course_stream_check;
ALTER TABLE registrations ADD CONSTRAINT registrations_course_stream_check
CHECK (
  course_stream IS NULL
  OR (
    CASE lower(btrim(selected_course))
      WHEN 'graphic design' THEN course_stream IN ('1', '2', '3', '4', '5', '6')
      WHEN 'graphics design' THEN course_stream IN ('1', '2', '3', '4', '5', '6')
      WHEN 'video & photo editing' THEN course_stream IN ('1', '2', '3', '4')
      WHEN 'data analysis' THEN course_stream IN ('1', '2', '3')
      WHEN 'computer appreciation' THEN course_stream IN ('1', '2', '3')
      WHEN 'ai content creation' THEN course_stream IN ('1', '2')
      ELSE course_stream IN ('1', '2')
    END
  )
);

ALTER TABLE registrations DROP CONSTRAINT IF EXISTS registrations_class_group_check;
ALTER TABLE registrations ADD CONSTRAINT registrations_class_group_check
CHECK (class_group IS NULL OR class_group IN ('A', 'B', 'C'));

CREATE INDEX IF NOT EXISTS registrations_course_stream_idx
ON registrations (selected_course, course_stream, class_group);

CREATE UNIQUE INDEX IF NOT EXISTS registrations_email_key
ON registrations (lower(btrim(email)));

CREATE UNIQUE INDEX IF NOT EXISTS registrations_phone_number_key
ON registrations (
  (
    CASE
      WHEN regexp_replace(phone_number, '[^0-9]', '', 'g') LIKE '234%'
        THEN '0' || substr(regexp_replace(phone_number, '[^0-9]', '', 'g'), 4)
      ELSE regexp_replace(phone_number, '[^0-9]', '', 'g')
    END
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS registrations_bank_account_key
ON registrations (lower(btrim(bank_name)), btrim(account_number));

CREATE INDEX IF NOT EXISTS registrations_cohort5_next_steps_unsent_idx
ON registrations (created_at, id)
WHERE btrim(email) <> '' AND cohort5_next_steps_email_sent_at IS NULL;