-- 013_seller_profile_extras.sql
-- Adds logo/banner/trade license/nid columns to seller_profiles.
-- Run after approval.

ALTER TABLE seller_profiles
  ADD COLUMN IF NOT EXISTS logo_url text,
  ADD COLUMN IF NOT EXISTS banner_url text,
  ADD COLUMN IF NOT EXISTS trade_license text,
  ADD COLUMN IF NOT EXISTS nid_number text;

-- backfill logo_url from legacy logo column if present
UPDATE seller_profiles SET logo_url = COALESCE(logo_url, logo) WHERE logo IS NOT NULL;
