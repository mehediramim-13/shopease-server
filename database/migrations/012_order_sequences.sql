CREATE TABLE IF NOT EXISTS daily_order_sequences (
  order_date text PRIMARY KEY CHECK (order_date ~ '^[0-9]{8}$'),
  last_value integer NOT NULL CHECK (last_value > 0)
);
