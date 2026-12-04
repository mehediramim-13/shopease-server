CREATE TABLE IF NOT EXISTS payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  method payment_method NOT NULL, tran_id text NOT NULL UNIQUE, val_id text UNIQUE,
  amount numeric(12,2) NOT NULL, currency text NOT NULL DEFAULT 'BDT',
  status payment_status NOT NULL DEFAULT 'pending', gateway_response jsonb NOT NULL DEFAULT '{}',
  paid_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payments_order_idx ON payments(order_id);
