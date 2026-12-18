ALTER TABLE registrations ADD COLUMN IF NOT EXISTS course_stream TEXT;
ALTER TABLE registrations ADD COLUMN IF NOT EXISTS class_group TEXT;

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

UPDATE registrations
SET course_stream = CASE lower(btrim(selected_course))
      WHEN 'graphic design' THEN (ARRAY['1', '2', '3', '4', '5', '6'])[floor(random() * 6) + 1]
      WHEN 'graphics design' THEN (ARRAY['1', '2', '3', '4', '5', '6'])[floor(random() * 6) + 1]
      WHEN 'video & photo editing' THEN (ARRAY['1', '2', '3', '4'])[floor(random() * 4) + 1]
      WHEN 'data analysis' THEN (ARRAY['1', '2', '3'])[floor(random() * 3) + 1]
      WHEN 'computer appreciation' THEN (ARRAY['1', '2', '3'])[floor(random() * 3) + 1]
      WHEN 'ai content creation' THEN (ARRAY['1', '2'])[floor(random() * 2) + 1]
      ELSE course_stream
    END,
    class_group = COALESCE(class_group, (ARRAY['A', 'B', 'C'])[floor(random() * 3) + 1]),
    updated_at = now()
WHERE lower(btrim(selected_course)) IN (
  'graphic design', 'graphics design', 'video & photo editing',
  'data analysis', 'computer appreciation', 'ai content creation'
)
  AND (course_stream IS NULL OR class_group IS NULL);
