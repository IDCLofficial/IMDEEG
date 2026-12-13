ALTER TABLE registrations ADD COLUMN IF NOT EXISTS course_stream TEXT;
ALTER TABLE registrations ADD COLUMN IF NOT EXISTS class_group TEXT;

ALTER TABLE registrations DROP CONSTRAINT IF EXISTS registrations_course_stream_check;
ALTER TABLE registrations ADD CONSTRAINT registrations_course_stream_check
CHECK (course_stream IS NULL OR course_stream IN ('1', '2'));

ALTER TABLE registrations DROP CONSTRAINT IF EXISTS registrations_class_group_check;
ALTER TABLE registrations ADD CONSTRAINT registrations_class_group_check
CHECK (class_group IS NULL OR class_group IN ('A', 'B', 'C'));

CREATE INDEX IF NOT EXISTS registrations_course_stream_idx
ON registrations (selected_course, course_stream, class_group);

UPDATE registrations
SET course_stream = CASE WHEN random() < 0.5 THEN '1' ELSE '2' END,
    class_group = (ARRAY['A', 'B', 'C'])[floor(random() * 3) + 1],
    updated_at = now()
WHERE lower(btrim(selected_course)) = 'graphic design'
  AND (course_stream IS NULL OR class_group IS NULL);
