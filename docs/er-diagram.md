# Entity Relationship Diagram

The database has **8 domain tables**, plus a `_migrations` bookkeeping table that
records which files in `backend-server/migrations/` have been applied.

| Table | Added by |
|---|---|
| `merchants` | `001_initial_schema.sql` (+ `timezone` in `007`, country/dial code in `008`) |
| `employees` | `001_initial_schema.sql` (+ per-merchant phone uniqueness in `006`) |
| `location_logs` | `001_initial_schema.sql` (+ `recorded_at` in `002`) |
| `inventory` | `001_initial_schema.sql` |
| `orders` | `001_initial_schema.sql` (+ `updated_at` in `004`, `client_id` replacing the free-text client columns in `009`) |
| `order_items` | `001_initial_schema.sql` (+ nullable `product_id` and `product_name` in `005`) |
| `order_status_log` | `003_add_order_status_log.sql` |
| `clients` | `009_add_clients.sql` |

## Table Structure

### merchants
| Column           | Type         | Constraints                |
|------------------|--------------|----------------------------|
| merchant_id      | UUID         | PK, DEFAULT gen_random_uuid() |
| business_name    | VARCHAR(255) | NOT NULL                   |
| email            | VARCHAR(255) | UNIQUE, NOT NULL           |
| password_hash    | VARCHAR(255) | NOT NULL                   |
| login_start_time | TIME         | DEFAULT '08:00:00'          |
| timezone         | VARCHAR(64)  | NOT NULL DEFAULT 'UTC' — IANA zone used to evaluate `login_start_time` |
| country_code     | VARCHAR(2)   | NOT NULL DEFAULT 'IN' — ISO-3166-1 alpha-2, chosen at registration |
| dial_code        | VARCHAR(6)   | NOT NULL DEFAULT '+91' — derived from `country_code`, denormalised |
| created_at       | TIMESTAMPTZ  | DEFAULT NOW()              |

Every phone number stored under a merchant is composed as
`<dial_code><national number>`, so no client ever hardcodes a country prefix.

### employees
| Column          | Type         | Constraints                         |
|-----------------|--------------|-------------------------------------|
| employee_id     | UUID         | PK, DEFAULT gen_random_uuid()       |
| merchant_id     | UUID         | FK → merchants(merchant_id) ON DELETE CASCADE |
| name            | VARCHAR(255) | NOT NULL                            |
| phone_number    | VARCHAR(20)  | NOT NULL, E.164 (e.g. `+919876543210`) — UNIQUE **per merchant**, see below |
| password_hash   | VARCHAR(255) | NOT NULL                            |
| employee_code   | VARCHAR(20)  | UNIQUE (globally), NOT NULL         |
| status          | VARCHAR(20)  | DEFAULT 'active', CHECK IN ('active','suspended') |
| assigned_region | VARCHAR(255) |                                     |
| fcm_token       | TEXT         |                                     |
| created_at      | TIMESTAMPTZ  | DEFAULT NOW()                       |

**Constraint:** `UNIQUE (merchant_id, phone_number)` — the same person can be
employed by two different merchants. Login disambiguates with `employee_code`.

**Indexes:** `idx_employees_merchant` ON (merchant_id) · `idx_employees_phone` ON (phone_number)

### location_logs
| Column      | Type          | Constraints                         |
|-------------|---------------|-------------------------------------|
| log_id      | UUID          | PK, DEFAULT gen_random_uuid()       |
| employee_id | UUID          | FK → employees(employee_id) ON DELETE CASCADE |
| latitude    | DECIMAL(10,7) | NOT NULL                            |
| longitude   | DECIMAL(10,7) | NOT NULL                            |
| timestamp   | TIMESTAMPTZ   | DEFAULT NOW() — when the server stored it |
| recorded_at | TIMESTAMPTZ   | when the device captured it (offline batches) |

**Index:** idx_location_logs_employee ON (employee_id, timestamp DESC)

### inventory
| Column             | Type          | Constraints                         |
|--------------------|---------------|-------------------------------------|
| product_id         | UUID          | PK, DEFAULT gen_random_uuid()       |
| merchant_id        | UUID          | FK → merchants(merchant_id) ON DELETE CASCADE |
| product_name       | VARCHAR(255)  | NOT NULL                            |
| category           | VARCHAR(100)  |                                     |
| quantity_available | INT           | NOT NULL DEFAULT 0                  |
| price              | DECIMAL(12,2) | NOT NULL                            |
| last_updated       | TIMESTAMPTZ   | DEFAULT NOW()                       |

**Index:** idx_inventory_merchant ON (merchant_id)

### orders
| Column         | Type         | Constraints                         |
|----------------|--------------|-------------------------------------|
| order_id       | UUID         | PK, DEFAULT gen_random_uuid()       |
| employee_id    | UUID         | FK → employees(employee_id) ON DELETE CASCADE |
| client_id      | UUID         | NOT NULL, FK → clients(client_id) ON DELETE **RESTRICT** |
| status         | VARCHAR(20)  | DEFAULT 'pending', CHECK IN ('pending','confirmed','shipped','delivered','cancelled') |
| created_at     | TIMESTAMPTZ  | DEFAULT NOW()                       |
| updated_at     | TIMESTAMPTZ  | set on insert and on every edit or status change |

**Indexes:** idx_orders_employee ON (employee_id) · idx_orders_client ON (client_id)

The FK is `RESTRICT`, not `CASCADE` or `SET NULL`: an order carries no snapshot
of the client's details, so removing the client row would leave the order with
nothing to display. A client that has orders can only be archived.

### clients
Merchant-curated list of shops. Salesmen order against this list and cannot
create or edit entries.

| Column        | Type          | Constraints                         |
|---------------|---------------|-------------------------------------|
| client_id     | UUID          | PK, DEFAULT gen_random_uuid()       |
| merchant_id   | UUID          | FK → merchants(merchant_id) ON DELETE CASCADE |
| business_name | VARCHAR(255)  | NOT NULL                            |
| phone_number  | VARCHAR(20)   | NOT NULL, E.164 — UNIQUE per merchant |
| latitude      | DECIMAL(10,7) | NOT NULL — set with the map picker  |
| longitude     | DECIMAL(10,7) | NOT NULL                            |
| address       | VARCHAR(500)  | optional label for the pin          |
| image_path    | VARCHAR(255)  | storefront JPEG, relative to the uploads root |
| is_active     | BOOLEAN       | NOT NULL DEFAULT TRUE — archived clients are hidden from salesmen |
| created_at    | TIMESTAMPTZ   | NOT NULL DEFAULT NOW()              |
| updated_at    | TIMESTAMPTZ   | NOT NULL DEFAULT NOW()              |

**Constraint:** `UNIQUE (merchant_id, phone_number)` — same reasoning as
employees: two merchants may serve the same shop.

**Indexes:** `idx_clients_merchant` ON (merchant_id) ·
`idx_clients_merchant_active` ON (merchant_id, is_active)

### order_items
| Column        | Type          | Constraints                         |
|---------------|---------------|-------------------------------------|
| order_item_id | UUID          | PK, DEFAULT gen_random_uuid()       |
| order_id      | UUID          | FK → orders(order_id) ON DELETE CASCADE |
| product_id    | UUID          | NULLABLE, FK → inventory(product_id) ON DELETE SET NULL |
| quantity      | INT           | NOT NULL, CHECK > 0                 |
| unit_price    | DECIMAL(12,2) | NOT NULL — price snapshot taken when the order was placed |
| product_name  | VARCHAR(255)  | name snapshot, so the line stays readable after the product is deleted |

`product_id` is deliberately nullable: it must be, for `ON DELETE SET NULL` to
fire at all. The `unit_price` / `product_name` snapshots are what preserve order
history when a product is removed from the catalogue.

**Indexes:** idx_order_items_order ON (order_id) · idx_order_items_product ON (product_id)

### order_status_log
| Column      | Type         | Constraints                         |
|-------------|--------------|-------------------------------------|
| log_id      | UUID         | PK, DEFAULT gen_random_uuid()       |
| order_id    | UUID         | FK → orders(order_id) ON DELETE CASCADE |
| old_status  | VARCHAR(20)  | NULL for the initial entry          |
| new_status  | VARCHAR(20)  | NOT NULL                            |
| changed_by  | VARCHAR(50)  | DEFAULT 'merchant'                  |
| created_at  | TIMESTAMPTZ  | DEFAULT NOW()                       |

Powers the status timeline on the order detail page.

**Index:** idx_order_status_log_order ON (order_id, created_at)

## Relationships (Mermaid Diagram)

```mermaid
erDiagram
    merchants ||--o{ employees : "has"
    merchants ||--o{ inventory : "owns"
    employees ||--o{ location_logs : "generates"
    employees ||--o{ orders : "places"
    orders ||--o{ order_items : "contains"
    orders ||--o{ order_status_log : "logs"
    merchants ||--o{ clients : "vets"
    clients ||--o{ orders : "receives"
    inventory ||--o{ order_items : "references"

    merchants {
        uuid merchant_id PK
        varchar business_name
        varchar email
        varchar password_hash
        time login_start_time
        varchar timezone
        varchar country_code
        varchar dial_code
        timestamptz created_at
    }

    employees {
        uuid employee_id PK
        uuid merchant_id FK
        varchar name
        varchar phone_number
        varchar password_hash
        varchar employee_code
        varchar status
        varchar assigned_region
        text fcm_token
        timestamptz created_at
    }

    location_logs {
        uuid log_id PK
        uuid employee_id FK
        decimal latitude
        decimal longitude
        timestamptz timestamp
        timestamptz recorded_at
    }

    inventory {
        uuid product_id PK
        uuid merchant_id FK
        varchar product_name
        varchar category
        int quantity_available
        decimal price
        timestamptz last_updated
    }

    clients {
        uuid client_id PK
        uuid merchant_id FK
        varchar business_name
        varchar phone_number
        decimal latitude
        decimal longitude
        varchar address
        varchar image_path
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }

    orders {
        uuid order_id PK
        uuid employee_id FK
        uuid client_id FK
        varchar status
        timestamptz created_at
        timestamptz updated_at
    }

    order_items {
        uuid order_item_id PK
        uuid order_id FK
        uuid product_id FK
        int quantity
        decimal unit_price
        varchar product_name
    }

    order_status_log {
        uuid log_id PK
        uuid order_id FK
        varchar old_status
        varchar new_status
        varchar changed_by
        timestamptz created_at
    }
```

## Key Business Rules

1. **Cascade Delete:** Deleting a merchant removes all their employees, inventory, and location logs.
2. **Stock Integrity:** Placing an order atomically deducts `quantity_available` — if there is insufficient stock, the entire order is rolled back.
3. **Stock Reconciliation:** Cancelling an order returns every item to stock, and
   editing an order's item list returns the old quantities before reserving the
   new ones — both inside the same transaction as the change itself.
   Deleting an order makes no stock adjustment: `cancelled` already gave the
   stock back, and `delivered` legitimately consumed it.
4. **Status Transitions** are whitelisted (`Order.STATUS_TRANSITIONS`):
   - `pending` → confirmed, shipped, cancelled
   - `confirmed` → shipped, cancelled
   - `shipped` → delivered, cancelled
   - `delivered` and `cancelled` are terminal.

   Terminal states are what guarantee a cancelled order can only restock once.
5. **Time Restriction:** Employees can only log in or report location after the
   merchant's `login_start_time`, evaluated in the merchant's `timezone` and
   enforced server-side.
6. **Unique Constraints:** `email` (merchants) and `employee_code` (employees)
   are globally unique; `phone_number` is unique only within a merchant.
7. **Status Values:** Employees: `active`, `suspended`. Orders: `pending`,
   `confirmed`, `shipped`, `delivered`, `cancelled`.
8. **Client Book:** only a merchant may add, edit, archive or delete clients.
   Salesmen get a read-only, active-only view and must pick from it — the API
   rejects an order that carries client details instead of a `clientId`.
9. **Phone Numbers** are stored in E.164. Clients submit only the *national*
   number; the server prefixes the owning merchant's `dial_code`. The supported
   countries live in `backend-server/src/utils/countries.js`, mirrored in
   `merchant-website/lib/countries.js` and
   `salesman-android-app/src/constants/countries.js` — a test asserts the three
   lists stay identical.
