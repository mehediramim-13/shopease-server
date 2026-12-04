-- 015_review_hidden.sql (run after approval)
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS is_hidden boolean NOT NULL DEFAULT false;
