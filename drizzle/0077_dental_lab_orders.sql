-- Work sent to a dental laboratory gets its own type, so blood tests stop showing in the dental lab list.
-- Only rows that surely came from the dental lab form move: the test form never fills these columns. A row with a bare
-- name can't be told apart, so it stays where it is, under «الفحوصات». Undo: set type back to 'lab' where 'dental_lab'.
UPDATE "orders" SET "type" = 'dental_lab'
WHERE "type" = 'lab' AND ("lab_name" IS NOT NULL OR "tooth" IS NOT NULL OR "sent_on" IS NOT NULL OR "received_on" IS NOT NULL);
