-- Demo catalogue categories. Safe to re-run.
INSERT INTO categories(name, slug, description, sort_order, image)
VALUES
  ('PC Components', 'pc-components', 'Processors, graphics cards, memory, storage, and core PC parts.', 0, 'https://live.staticflickr.com/4468/37962336546_52baba3da3_b.jpg'),
  ('Laptops', 'laptops', 'Work, study, creator, and gaming laptops.', 1, 'https://live.staticflickr.com/8809/17783465600_08cd924dff_b.jpg'),
  ('Mobile Phones', 'mobile-phones', 'Android and iOS smartphones for every budget.', 2, 'https://live.staticflickr.com/671/21135682726_f8f6da6372_b.jpg'),
  ('Gadgets', 'gadgets', 'Useful everyday technology and smart accessories.', 3, 'https://live.staticflickr.com/3790/13467474815_be54810773_b.jpg'),
  ('Accessories', 'accessories', 'Computer and mobile essentials.', 4, 'https://live.staticflickr.com/8521/29164807165_e0fb80614d_b.jpg'),
  ('Networking', 'networking', 'Routers, switches, adapters, and network security.', 5, 'https://live.staticflickr.com/7308/9736658840_61414bc1cb_b.jpg'),
  ('Gaming', 'gaming', 'Consoles, controllers, headsets, and gaming gear.', 6, 'https://live.staticflickr.com/2917/14482782276_36c92ea5ed_b.jpg'),
  ('Monitors', 'monitors', 'High-quality monitors for productivity and gaming.', 7, 'https://live.staticflickr.com/3293/3126952638_de8f1c04d0_b.jpg'),
  ('Smart Home', 'smart-home', 'Connected security, lighting, and home automation.', 8, 'https://live.staticflickr.com/8662/16240928774_8c30467d2d_b.jpg'),
  ('Audio', 'audio', 'Headphones, earbuds, speakers, and microphones.', 9, 'https://live.staticflickr.com/3050/2339825670_6b577463c6_b.jpg'),
  ('Cameras', 'cameras', 'Digital cameras, lenses, and action cameras.', 10, 'https://live.staticflickr.com/762/31740445004_3f5a9b1c8c_b.jpg'),
  ('Office Equipment', 'office-equipment', 'Printers, scanners, UPS, and office essentials.', 11, 'https://live.staticflickr.com/3636/3314683588_fe92b4f818_b.jpg')
ON CONFLICT(slug) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  sort_order = EXCLUDED.sort_order,
  image = EXCLUDED.image,
  is_active = true;
