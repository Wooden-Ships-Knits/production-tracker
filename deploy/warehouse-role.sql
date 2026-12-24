-- Read-only role for FCL / AIR on /st5 (backend/app/sf_shipping.py) and the yarn a kanban item needs on
-- /terima-benang (backend/app/yarn_needs.py): the production tracker reads three tables of web-apps' Salesforce
-- copy and nothing else: salesforce.sales_order (SO number, Est. Shipment, order date, deleted), and
-- salesforce.product with salesforce.product_detail (a product's SKU and its list of materials). Run once on reports-vm as the postgres superuser, after web-apps has created the schema:
--   docker exec -i warehouse-postgres psql -U postgres -d shopify -v pw="'<password>'" < deploy/warehouse-role.sql
-- Then put postgresql://tracker_reader:<password>@postgres:5432/shopify in .env as SALESFORCE_DATABASE_URL,
-- in ~/production-tracker and in ~/production-tracker-dev (staging may share the role), and run
-- sh deploy/update.sh (or let the next deploy do it). The wholesale dashboard's role is the model
-- (../wholesale-dashboard/deploy/db-role.sql).

CREATE ROLE tracker_reader LOGIN PASSWORD :pw;
ALTER ROLE tracker_reader SET default_transaction_read_only = on;
ALTER ROLE tracker_reader SET statement_timeout = '60s';

GRANT CONNECT ON DATABASE shopify TO tracker_reader;
GRANT USAGE ON SCHEMA salesforce TO tracker_reader;
GRANT SELECT ON salesforce.sales_order TO tracker_reader;
-- Since 2026-12-24 (Terima benang). A role made before needs only this line, run once.
GRANT SELECT ON salesforce.product, salesforce.product_detail TO tracker_reader;
