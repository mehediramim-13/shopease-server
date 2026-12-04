CREATE TABLE IF NOT EXISTS orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_number text NOT NULL UNIQUE,
  user_id text NOT NULL REFERENCES "user"(id), address_snapshot jsonb NOT NULL,
  subtotal numeric(12,2) NOT NULL CHECK (subtotal >= 0), shipping_fee numeric(12,2) NOT NULL CHECK (shipping_fee >= 0),
  discount numeric(12,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  total numeric(12,2) NOT NULL CHECK (total >= 0), status order_status NOT NULL DEFAULT 'placed',
  payment_method payment_method NOT NULL, payment_status payment_status NOT NULL DEFAULT 'pending',
  notes text, cancelled_reason text, cancelled_by text REFERENCES "user"(id),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orders_user_idx ON orders(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_status_idx ON orders(status, created_at DESC);
CREATE TABLE IF NOT EXISTS order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id uuid REFERENCES products(id) ON DELETE SET NULL, seller_id text NOT NULL REFERENCES "user"(id),
  title_snapshot text NOT NULL, price_snapshot numeric(12,2) NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0), line_total numeric(12,2) NOT NULL,
  item_status order_status NOT NULL DEFAULT 'placed', created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_items_seller_idx ON order_items(seller_id, item_status);
CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items(order_id);
CREATE TABLE IF NOT EXISTS order_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  from_status order_status, to_status order_status NOT NULL,
  changed_by text REFERENCES "user"(id) ON DELETE SET NULL, note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
