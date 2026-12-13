UPDATE registrations
SET course_stream = CASE WHEN random() < 0.5 THEN '1' ELSE '2' END,
    class_group = (ARRAY['A', 'B', 'C'])[floor(random() * 3) + 1],
    updated_at = now()
WHERE lower(btrim(selected_course)) = 'video & photo editing'
  AND (course_stream IS NULL OR class_group IS NULL);
