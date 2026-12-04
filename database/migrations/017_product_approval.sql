-- 017_product_approval.sql (run after approval)
ALTER TABLE products ADD COLUMN IF NOT EXISTS is_approved boolean NOT NULL DEFAULT true;
