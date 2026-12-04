CREATE OR REPLACE FUNCTION update_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END $$;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['seller_profiles','addresses','categories','products','cart_items','orders','order_items','payments','reviews'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I_updated_at ON %I', t, t);
    EXECUTE format('CREATE TRIGGER %I_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION update_updated_at()', t, t);
  END LOOP;
END $$;
CREATE OR REPLACE FUNCTION sync_product_rating() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target_id uuid;
BEGIN
  target_id := COALESCE(NEW.product_id, OLD.product_id);
  UPDATE products SET
    avg_rating = COALESCE((SELECT round(avg(rating)::numeric, 2) FROM reviews WHERE product_id = target_id), 0),
    rating_count = (SELECT count(*) FROM reviews WHERE product_id = target_id)
  WHERE id = target_id;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS reviews_sync_rating ON reviews;
CREATE TRIGGER reviews_sync_rating AFTER INSERT OR UPDATE OR DELETE ON reviews
FOR EACH ROW EXECUTE FUNCTION sync_product_rating();
