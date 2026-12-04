CREATE TABLE IF NOT EXISTS seller_profiles (
  user_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  shop_name text NOT NULL, shop_slug text NOT NULL UNIQUE, description text, logo text,
  phone text, address text, district text, approved_by text REFERENCES "user"(id) ON DELETE SET NULL,
  approved_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  label text NOT NULL DEFAULT 'Home', full_name text NOT NULL, phone text NOT NULL,
  address_line text NOT NULL, area text, district text NOT NULL, division text,
  is_inside_dhaka boolean NOT NULL DEFAULT false, is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS addresses_user_idx ON addresses(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS addresses_one_default_idx ON addresses(user_id) WHERE is_default;
