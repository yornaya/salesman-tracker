-- 001_initial_schema.sql
-- Creates all initial tables for the Salesman Tracker system.

CREATE TABLE IF NOT EXISTS merchants (
  merchant_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_name  VARCHAR(255) NOT NULL,
  email          VARCHAR(255) UNIQUE NOT NULL,
  password_hash  VARCHAR(255) NOT NULL,
  login_start_time TIME DEFAULT '08:00:00',
  created_at     TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS employees (
  employee_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id     UUID NOT NULL REFERENCES merchants(merchant_id) ON DELETE CASCADE,
  name            VARCHAR(255) NOT NULL,
  phone_number    VARCHAR(20) UNIQUE NOT NULL,
  password_hash   VARCHAR(255) NOT NULL,
  employee_code   VARCHAR(20) UNIQUE NOT NULL,
  status          VARCHAR(20) DEFAULT 'active' CHECK (status IN ('active','suspended')),
  assigned_region VARCHAR(255),
  fcm_token       TEXT,
  created_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS location_logs (
  log_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES employees(employee_id) ON DELETE CASCADE,
  latitude    DECIMAL(10,7) NOT NULL,
  longitude   DECIMAL(10,7) NOT NULL,
  timestamp   TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS inventory (
  product_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id      UUID NOT NULL REFERENCES merchants(merchant_id) ON DELETE CASCADE,
  product_name     VARCHAR(255) NOT NULL,
  category         VARCHAR(100),
  quantity_available INT NOT NULL DEFAULT 0,
  price            DECIMAL(12,2) NOT NULL,
  last_updated     TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS orders (
  order_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id   UUID NOT NULL REFERENCES employees(employee_id) ON DELETE CASCADE,
  client_name   VARCHAR(255) NOT NULL,
  client_contact VARCHAR(100),
  client_address VARCHAR(255),
  status        VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending','confirmed','shipped','delivered','cancelled')),
  created_at    TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS order_items (
  order_item_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id      UUID NOT NULL REFERENCES orders(order_id) ON DELETE CASCADE,
  product_id    UUID NOT NULL REFERENCES inventory(product_id) ON DELETE SET NULL,
  quantity      INT NOT NULL CHECK (quantity > 0),
  unit_price    DECIMAL(12,2) NOT NULL
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_location_logs_employee ON location_logs(employee_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_employees_merchant ON employees(merchant_id);
CREATE INDEX IF NOT EXISTS idx_inventory_merchant ON inventory(merchant_id);
CREATE INDEX IF NOT EXISTS idx_orders_employee ON orders(employee_id);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_product ON order_items(product_id);
