CREATE INDEX CONCURRENTLY IF NOT EXISTS registrations_nin_digits_idx
	ON registrations (regexp_replace(nin, '[^0-9]', '', 'g'));
