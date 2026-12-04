-- One delivered demo order that backs the three sample reviews.
INSERT INTO orders(id, order_number, user_id, address_snapshot, subtotal, shipping_fee, discount, total, status, payment_method, payment_status)
SELECT '11111111-1111-1111-1111-111111111111'::uuid, 'SE-DEMO-REVIEWS-0001', (SELECT id FROM "user" WHERE email = 'customer@example.com'),
       '{"full_name":"Demo Customer","address_line":"Dhaka, Bangladesh","district":"Dhaka","phone":"01700000000"}'::jsonb,
       (SELECT sum(price)::numeric(12,2) FROM products WHERE slug IN ('pc-components-amd-ryzen-5-5600-processor', 'pc-components-amd-ryzen-7-7800x3d-processor', 'pc-components-amd-ryzen-9-7950x-processor')),
       0, 0,
       (SELECT sum(price)::numeric(12,2) FROM products WHERE slug IN ('pc-components-amd-ryzen-5-5600-processor', 'pc-components-amd-ryzen-7-7800x3d-processor', 'pc-components-amd-ryzen-9-7950x-processor')),
       'delivered', 'cod', 'paid'
ON CONFLICT(order_number) DO UPDATE SET
  status = 'delivered', payment_status = 'paid',
  subtotal = EXCLUDED.subtotal, total = EXCLUDED.total;

DELETE FROM order_items WHERE order_id = '11111111-1111-1111-1111-111111111111'::uuid;

INSERT INTO order_items(order_id, product_id, seller_id, title_snapshot, price_snapshot, quantity, line_total, item_status)
SELECT '11111111-1111-1111-1111-111111111111'::uuid, p.id, p.seller_id, p.title, p.price, 1, p.price, 'delivered'
FROM products p
WHERE p.slug IN ('pc-components-amd-ryzen-5-5600-processor', 'pc-components-amd-ryzen-7-7800x3d-processor', 'pc-components-amd-ryzen-9-7950x-processor');

INSERT INTO reviews(product_id, user_id, order_id, rating, comment)
SELECT p.id, (SELECT id FROM "user" WHERE email = 'customer@example.com'), '11111111-1111-1111-1111-111111111111'::uuid, v.rating, v.comment
FROM (VALUES
  ('pc-components-amd-ryzen-5-5600-processor', 5, 'Excellent product and fast delivery.'),
  ('pc-components-amd-ryzen-7-7800x3d-processor', 4, 'Good value with official warranty.'),
  ('pc-components-amd-ryzen-9-7950x-processor', 3, 'Works as described; recommended seller.')
) AS v(slug, rating, comment)
JOIN products p ON p.slug = v.slug
ON CONFLICT(product_id, user_id) DO UPDATE SET
  order_id = EXCLUDED.order_id,
  rating = EXCLUDED.rating,
  comment = EXCLUDED.comment;

INSERT INTO order_status_history(order_id, to_status, note)
SELECT '11111111-1111-1111-1111-111111111111'::uuid, 'delivered', 'Seeded demo delivery'
WHERE NOT EXISTS (
  SELECT 1 FROM order_status_history
  WHERE order_id = '11111111-1111-1111-1111-111111111111'::uuid AND to_status = 'delivered'
);
