-- Demo users: their login details live in "user"/"account", shop details in
-- seller_profiles. Passwords are scrypt hashes compatible with Better Auth.
INSERT INTO "user"(id, name, email, "emailVerified", role, seller_status, is_active)
VALUES
  ('seed_seller_technova', 'Arif Hossain', 'technova@example.com', true, 'seller', 'approved', true),
  ('seed_seller_gadgetgrove', 'Nusrat Jahan', 'gadgetgrove@example.com', true, 'seller', 'approved', true),
  ('seed_seller_bytebeyond', 'Sakib Rahman', 'bytebeyond@example.com', true, 'seller', 'approved', true),
  ('seed_seller_nextgen', 'Farhana Akter', 'nextgen@example.com', true, 'seller', 'approved', true),
  ('seed_customer_demo', 'Demo Customer', 'customer@example.com', true, 'customer', 'none', true)
ON CONFLICT(email) DO UPDATE SET
  name = EXCLUDED.name,
  role = EXCLUDED.role,
  seller_status = EXCLUDED.seller_status,
  is_active = true;

INSERT INTO account(id, "accountId", "providerId", "userId", password)
VALUES
  ('seed_account_1', (SELECT id FROM "user" WHERE email = 'technova@example.com'), 'credential', (SELECT id FROM "user" WHERE email = 'technova@example.com'), '569f20de16994937b33801f669117dbb:396f4b707e8590b90ed6b4bca8687dd5fc6c870c55d52a89ea81aac42ba72072a540ae2df2249de810a833e518cb49c3a92218b37db7b0b93b1817963bf3f8ba'),
  ('seed_account_2', (SELECT id FROM "user" WHERE email = 'gadgetgrove@example.com'), 'credential', (SELECT id FROM "user" WHERE email = 'gadgetgrove@example.com'), '569f20de16994937b33801f669117dbb:396f4b707e8590b90ed6b4bca8687dd5fc6c870c55d52a89ea81aac42ba72072a540ae2df2249de810a833e518cb49c3a92218b37db7b0b93b1817963bf3f8ba'),
  ('seed_account_3', (SELECT id FROM "user" WHERE email = 'bytebeyond@example.com'), 'credential', (SELECT id FROM "user" WHERE email = 'bytebeyond@example.com'), '569f20de16994937b33801f669117dbb:396f4b707e8590b90ed6b4bca8687dd5fc6c870c55d52a89ea81aac42ba72072a540ae2df2249de810a833e518cb49c3a92218b37db7b0b93b1817963bf3f8ba'),
  ('seed_account_4', (SELECT id FROM "user" WHERE email = 'nextgen@example.com'), 'credential', (SELECT id FROM "user" WHERE email = 'nextgen@example.com'), '569f20de16994937b33801f669117dbb:396f4b707e8590b90ed6b4bca8687dd5fc6c870c55d52a89ea81aac42ba72072a540ae2df2249de810a833e518cb49c3a92218b37db7b0b93b1817963bf3f8ba'),
  ('seed_account_customer', (SELECT id FROM "user" WHERE email = 'customer@example.com'), 'credential', (SELECT id FROM "user" WHERE email = 'customer@example.com'), '569f20de16994937b33801f669117dbb:396f4b707e8590b90ed6b4bca8687dd5fc6c870c55d52a89ea81aac42ba72072a540ae2df2249de810a833e518cb49c3a92218b37db7b0b93b1817963bf3f8ba')
ON CONFLICT(id) DO UPDATE SET
  password = EXCLUDED.password,
  "userId" = EXCLUDED."userId",
  "accountId" = EXCLUDED."accountId";

INSERT INTO seller_profiles(user_id, shop_name, shop_slug, description, phone, address, district, approved_by, approved_at)
SELECT v.user_id, v.shop_name, v.shop_slug, v.description, v.phone, v.address, v.district,
       (SELECT id FROM "user" WHERE role = 'admin' ORDER BY id LIMIT 1), now()
FROM (VALUES
  ((SELECT id FROM "user" WHERE email = 'technova@example.com'), 'TechNova BD', 'technova-bd-1', 'TechNova BD brings genuine technology products with local warranty and dependable service.', '01700000000', 'Shop 1, Dhaka', 'Dhaka'),
  ((SELECT id FROM "user" WHERE email = 'gadgetgrove@example.com'), 'Gadget Grove', 'gadget-grove-2', 'Gadget Grove brings genuine technology products with local warranty and dependable service.', '01700000000', 'Shop 2, Chattogram', 'Chattogram'),
  ((SELECT id FROM "user" WHERE email = 'bytebeyond@example.com'), 'Byte & Beyond', 'byte-and-beyond-3', 'Byte & Beyond brings genuine technology products with local warranty and dependable service.', '01700000000', 'Shop 3, Dhaka', 'Dhaka'),
  ((SELECT id FROM "user" WHERE email = 'nextgen@example.com'), 'NextGen Devices', 'nextgen-devices-4', 'NextGen Devices brings genuine technology products with local warranty and dependable service.', '01700000000', 'Shop 4, Sylhet', 'Sylhet')
) AS v(user_id, shop_name, shop_slug, description, phone, address, district)
ON CONFLICT(user_id) DO UPDATE SET
  shop_name = EXCLUDED.shop_name,
  shop_slug = EXCLUDED.shop_slug,
  description = EXCLUDED.description,
  phone = EXCLUDED.phone,
  address = EXCLUDED.address,
  district = EXCLUDED.district,
  approved_at = now();
