-- PostgreSQL sequence'lerini tablodaki maksimum ID'lere göre senkronize et

-- system_nav
SELECT setval('system_nav_id_seq', COALESCE((SELECT MAX(id) FROM system_nav), 1));

-- system_department
SELECT setval('system_department_id_seq', COALESCE((SELECT MAX(id) FROM system_department), 1));

-- system_product
SELECT setval('system_product_id_seq', COALESCE((SELECT MAX(id) FROM system_product), 1));

-- users (eğer varsa)
SELECT setval('users_id_seq', COALESCE((SELECT MAX(id) FROM users), 1));

-- Diğer tablolar için de eklenebilir
-- SELECT setval('table_name_id_seq', COALESCE((SELECT MAX(id) FROM table_name), 1));

-- Sonuçları kontrol et
SELECT 'system_nav' as table_name, last_value FROM system_nav_id_seq
UNION ALL
SELECT 'system_department', last_value FROM system_department_id_seq
UNION ALL
SELECT 'system_product', last_value FROM system_product_id_seq;
