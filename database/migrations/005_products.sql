CREATE TABLE IF NOT EXISTS products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), seller_id text NOT NULL REFERENCES "user"(id),
  category_id uuid NOT NULL REFERENCES categories(id), title text NOT NULL, slug text NOT NULL UNIQUE,
  short_description text, description text, brand text, price numeric(12,2) NOT NULL CHECK (price >= 0),
  discount_price numeric(12,2) CHECK (discount_price >= 0 AND discount_price < price),
  sku text NOT NULL UNIQUE, stock_quantity integer NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
  low_stock_threshold integer NOT NULL DEFAULT 5 CHECK (low_stock_threshold >= 0),
  images jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(images) = 'array'),
  specifications jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(specifications) = 'object'),
  features text[] NOT NULL DEFAULT '{}', warranty text,
  avg_rating numeric(3,2) NOT NULL DEFAULT 0 CHECK (avg_rating BETWEEN 0 AND 5),
  rating_count integer NOT NULL DEFAULT 0 CHECK (rating_count >= 0),
  sold_count integer NOT NULL DEFAULT 0 CHECK (sold_count >= 0),
  is_active boolean NOT NULL DEFAULT true, is_featured boolean NOT NULL DEFAULT false,
  deleted_at timestamptz,
  search_vector tsvector GENERATED ALWAYS AS (to_tsvector('simple', coalesce(title,'') || ' ' || coalesce(brand,'') || ' ' || coalesce(description,''))) STORED,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS products_category_idx ON products(category_id);
CREATE INDEX IF NOT EXISTS products_seller_idx ON products(seller_id);
CREATE INDEX IF NOT EXISTS products_price_idx ON products(price);
CREATE INDEX IF NOT EXISTS products_active_created_idx ON products(is_active, created_at DESC);
CREATE INDEX IF NOT EXISTS products_search_idx ON products USING GIN(search_vector);
CREATE INDEX IF NOT EXISTS products_specs_idx ON products USING GIN(specifications);
CREATE INDEX IF NOT EXISTS products_title_trgm_idx ON products USING GIN(title gin_trgm_ops);
