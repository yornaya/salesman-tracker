# Entity Relationship Diagram

The database has **14 domain tables**, plus a `_migrations` bookkeeping table
that records which files in `backend-server/migrations/` have been applied.

| Table | Added by |
|---|---|
| `merchants` | `001` (+ `timezone` in `007`, country/dial code in `008`, auth hardening in `014`) |
| `employees` | `001` (+ tracking state in `010`, geofence in `013`, auth hardening in `014`, platform-wide phone uniqueness in `015`) |
| `location_logs` | `001` (+ `recorded_at` in `002`) |
| `inventory` | `001` |
| `orders` | `001` (+ `updated_at` in `004`, `client_id` in `009`, `remarks` in `011`) |
| `order_items` | `001` (+ nullable `product_id` and name snapshot in `005`, polymorphic lines in `012`) |
| `order_status_log` | `003` |
| `clients` | `009` |
| `services` | `012_add_services_and_bundles.sql` |
| `bundles` | `012` |
| `bundle_components` | `012` |
| `order_item_components` | `012` |
| `geofence_events` | `013_add_employee_geofence.sql` |
| `audit_log` | `014_add_auth_hardening.sql` |

`015_global_unique_employee_phone.sql` adds no table; it restores
`UNIQUE (phone_number)` on `employees`.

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
| token_version    | INT          | NOT NULL DEFAULT 0 — bumped to revoke every token issued so far |
| failed_login_attempts | INT     | NOT NULL DEFAULT 0 — consecutive failures |
| locked_until     | TIMESTAMPTZ  | end of the current login backoff, NULL when not throttled |
| created_at       | TIMESTAMPTZ  | DEFAULT NOW()              |

Every phone number stored under a merchant is composed as
`<dial_code><national number>`, so no client ever hardcodes a country prefix.

### employees
| Column          | Type         | Constraints                         |
|-----------------|--------------|-------------------------------------|
| employee_id     | UUID         | PK, DEFAULT gen_random_uuid()       |
| merchant_id     | UUID         | FK → merchants(merchant_id) ON DELETE CASCADE |
| name            | VARCHAR(255) | NOT NULL                            |
| phone_number    | VARCHAR(20)  | NOT NULL, E.164 (e.g. `+919876543210`) — UNIQUE **platform-wide**, see below |
| password_hash   | VARCHAR(255) | NOT NULL                            |
| employee_code   | VARCHAR(20)  | UNIQUE (globally), NOT NULL         |
| status          | VARCHAR(20)  | DEFAULT 'active', CHECK IN ('active','suspended') |
| assigned_region | VARCHAR(255) |                                     |
| fcm_token       | TEXT         |                                     |
| is_tracking     | BOOLEAN      | NOT NULL DEFAULT FALSE — currently reporting location |
| geofence_latitude  | DECIMAL(10,7) | centre of the working area       |
| geofence_longitude | DECIMAL(10,7) |                                  |
| geofence_radius_m  | INT       | CHECK > 0                           |
| is_outside_geofence | BOOLEAN  | NOT NULL DEFAULT FALSE              |
| geofence_alerted_at | TIMESTAMPTZ | last breach alert, for re-alert throttling |
| token_version   | INT          | NOT NULL DEFAULT 0                  |
| failed_login_attempts | INT    | NOT NULL DEFAULT 0                  |
| locked_until    | TIMESTAMPTZ  |                                     |
| created_at      | TIMESTAMPTZ  | DEFAULT NOW()                       |

**Constraint:** `employees_geofence_complete` — the three geofence columns are
all set or all NULL. A half-set fence would never fire.

**Constraint:** `UNIQUE (phone_number)` (migration 015) — a phone number
identifies exactly one salesman anywhere on the platform.

Migration 006 had relaxed this to `UNIQUE (merchant_id, phone_number)` so one
person could work for two merchants. That made a phone number an ambiguous
login identifier: the server had to ask for an employee code to tell two rows
apart, and the app grew a lookup to recover a forgotten code. Restoring the
global constraint removes the ambiguity at its source — login resolves from the
number alone, and the recovery path has nothing left to recover.

The trade is deliberate: one person cannot be employed by two merchants under
the same number. They would need a second number.

The duplicate check in the controllers is therefore *not* merchant-scoped. It
reports only that a number is taken, never by whom, so it cannot be used to
enumerate another merchant's roster.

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
| remarks        | TEXT         | optional note from the salesman, max 500 chars |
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

**Constraint:** `UNIQUE (merchant_id, phone_number)` — deliberately *unlike*
employees, which are unique platform-wide. Two merchants may serve the same
shop, and a client is never a login identity, so there is no ambiguity to
avoid.

**Indexes:** `idx_clients_merchant` ON (merchant_id) ·
`idx_clients_merchant_active` ON (merchant_id, is_active)

### order_items
| Column        | Type          | Constraints                         |
|---------------|---------------|-------------------------------------|
| order_item_id | UUID          | PK, DEFAULT gen_random_uuid()       |
| order_id      | UUID          | FK → orders(order_id) ON DELETE CASCADE |
| item_kind     | VARCHAR(20)   | NOT NULL DEFAULT 'product', CHECK IN ('product','service','bundle') |
| product_id    | UUID          | NULLABLE, FK → inventory(product_id) ON DELETE SET NULL |
| service_id    | UUID          | NULLABLE, FK → services(service_id) ON DELETE SET NULL |
| bundle_id     | UUID          | NULLABLE, FK → bundles(bundle_id) ON DELETE SET NULL |
| item_name     | VARCHAR(255)  | name snapshot (renamed from `product_name` in `012`) |
| quantity      | INT           | NOT NULL, CHECK > 0                 |
| unit_price    | DECIMAL(12,2) | NOT NULL — price actually charged   |
| list_price    | DECIMAL(12,2) | undiscounted price, so a bundle's saving stays visible |

A line is a product, a service or a bundle — `item_kind` says which, and the
matching id column is the only one populated.

The id columns are deliberately nullable: they must be, for `ON DELETE SET
NULL` to fire at all. The `unit_price` / `item_name` snapshots are what preserve
order history when a catalogue entry is removed.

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

### services
Labour a merchant sells — repairs, assembly, callouts. No stock: a service can
be sold any number of times.

| Column           | Type          | Constraints                         |
|------------------|---------------|-------------------------------------|
| service_id       | UUID          | PK, DEFAULT gen_random_uuid()       |
| merchant_id      | UUID          | FK → merchants(merchant_id) ON DELETE CASCADE |
| service_name     | VARCHAR(255)  | NOT NULL                            |
| category         | VARCHAR(100)  |                                     |
| description      | TEXT          |                                     |
| price            | DECIMAL(12,2) | NOT NULL                            |
| duration_minutes | INT           | indicative, shown in the catalogue  |
| is_active        | BOOLEAN       | NOT NULL DEFAULT TRUE — archived services are hidden from salesmen |
| created_at       | TIMESTAMPTZ   | DEFAULT NOW()                       |
| last_updated     | TIMESTAMPTZ   | DEFAULT NOW()                       |

### bundles
A kit of products and services sold together at a discount.

| Column           | Type          | Constraints                         |
|------------------|---------------|-------------------------------------|
| bundle_id        | UUID          | PK, DEFAULT gen_random_uuid()       |
| merchant_id      | UUID          | FK → merchants(merchant_id) ON DELETE CASCADE |
| bundle_name      | VARCHAR(255)  | NOT NULL                            |
| category         | VARCHAR(100)  |                                     |
| description      | TEXT          |                                     |
| pricing_mode     | VARCHAR(20)   | NOT NULL, CHECK IN ('discount_percent','discount_flat','fixed_price') |
| discount_percent | DECIMAL(5,2)  | set only when pricing_mode='discount_percent' |
| discount_flat    | DECIMAL(12,2) | set only when pricing_mode='discount_flat' |
| fixed_price      | DECIMAL(12,2) | set only when pricing_mode='fixed_price' |
| is_active        | BOOLEAN       | NOT NULL DEFAULT TRUE               |
| created_at       | TIMESTAMPTZ   | DEFAULT NOW()                       |
| last_updated     | TIMESTAMPTZ   | DEFAULT NOW()                       |

**Constraint:** `bundle_pricing_complete` — exactly the column matching
`pricing_mode` is populated. A bundle priced by a mode with no value would have
no price at all.

A bundle's price is derived from its components at read time, so changing a
part's price changes every bundle containing it. Money is compared in integer
paise, in SQL and in JavaScript alike, so ordering never disagrees with display.

### bundle_components
What is inside a bundle.

| Column              | Type        | Constraints                         |
|---------------------|-------------|-------------------------------------|
| bundle_component_id | UUID        | PK, DEFAULT gen_random_uuid()       |
| bundle_id           | UUID        | FK → bundles(bundle_id) ON DELETE CASCADE |
| item_kind           | VARCHAR(20) | NOT NULL, CHECK IN ('product','service') |
| product_id          | UUID        | FK → inventory(product_id) ON DELETE CASCADE |
| service_id          | UUID        | FK → services(service_id) ON DELETE CASCADE |
| quantity            | INT         | NOT NULL DEFAULT 1, CHECK > 0       |

**Constraints:** exactly one of `product_id` / `service_id` is set, matching
`item_kind`; unique partial indexes stop the same item appearing twice in one
bundle.

The FKs cascade, so the controller refuses to delete a product or service that
a bundle still contains — a `409` naming the bundles — rather than letting the
bundle silently become a different bundle.

### order_item_components
Snapshot of what a bundle contained at the moment it was ordered, so the line
stays readable after the bundle is edited or deleted.

| Column                  | Type          | Constraints                     |
|-------------------------|---------------|---------------------------------|
| order_item_component_id | UUID          | PK, DEFAULT gen_random_uuid()   |
| order_item_id           | UUID          | FK → order_items(order_item_id) ON DELETE CASCADE |
| item_kind               | VARCHAR(20)   | NOT NULL                        |
| product_id              | UUID          | nullable reference              |
| service_id              | UUID          | nullable reference              |
| item_name               | VARCHAR(255)  | NOT NULL — name snapshot        |
| quantity                | INT           | NOT NULL                        |
| unit_price              | DECIMAL(12,2) | NOT NULL — price snapshot       |

### geofence_events
One row per crossing out of a working area, closed when the salesman returns.

| Column      | Type          | Constraints                         |
|-------------|---------------|-------------------------------------|
| event_id    | UUID          | PK, DEFAULT gen_random_uuid()       |
| employee_id | UUID          | FK → employees(employee_id) ON DELETE CASCADE |
| latitude    | DECIMAL(10,7) | NOT NULL — where the breach was detected |
| longitude   | DECIMAL(10,7) | NOT NULL                            |
| distance_m  | INT           | NOT NULL — how far outside          |
| radius_m    | INT           | NOT NULL — the fence at that moment |
| started_at  | TIMESTAMPTZ   | NOT NULL DEFAULT NOW()              |
| returned_at | TIMESTAMPTZ   | NULL while still outside            |

Breach detection uses a haversine distance with hysteresis and a re-alert
throttle, so a salesman sitting on the boundary does not generate a stream of
alerts.

### audit_log
What a merchant did, and when. `order_status_log` and `geofence_events` cover
orders and movement; this covers everything else.

| Column       | Type        | Constraints                          |
|--------------|-------------|--------------------------------------|
| audit_id     | UUID        | PK, DEFAULT gen_random_uuid()        |
| actor_id     | UUID        | no FK — the trail must outlive the account |
| actor_role   | TEXT        | NOT NULL, CHECK IN ('merchant','employee','system') |
| actor_label  | TEXT        | name at the time, so the row reads after deletion |
| merchant_id  | UUID        | FK → merchants(merchant_id) ON DELETE CASCADE |
| action       | TEXT        | NOT NULL — e.g. product.delete, employee.reset_password |
| entity_type  | TEXT        |                                      |
| entity_id    | UUID        |                                      |
| entity_label | TEXT        | name of the thing acted on           |
| details      | JSONB       | never a password, hash or token      |
| ip_address   | TEXT        |                                      |
| created_at   | TIMESTAMPTZ | NOT NULL DEFAULT NOW()               |

`actor_id` deliberately carries no foreign key: `ON DELETE SET NULL` would
erase exactly the row worth keeping. Written inside the same transaction as the
action it records, and the write never throws — losing a log line is bad,
refusing to delete a product because the log is unavailable is worse.

**Indexes:** `idx_audit_log_merchant_time` ON (merchant_id, created_at DESC) ·
`idx_audit_log_entity` ON (entity_type, entity_id, created_at DESC)

## Relationships (Mermaid Diagram)


```mermaid
erDiagram
    merchants ||--o{ employees : "has"
    merchants ||--o{ inventory : "owns"
    merchants ||--o{ services : "offers"
    merchants ||--o{ bundles : "packages"
    merchants ||--o{ clients : "vets"
    merchants ||--o{ audit_log : "is recorded against"
    employees ||--o{ location_logs : "generates"
    employees ||--o{ geofence_events : "triggers"
    employees ||--o{ orders : "places"
    clients ||--o{ orders : "receives"
    orders ||--o{ order_items : "contains"
    orders ||--o{ order_status_log : "logs"
    inventory ||--o{ order_items : "references"
    services ||--o{ order_items : "references"
    bundles ||--o{ order_items : "references"
    bundles ||--o{ bundle_components : "is made of"
    inventory ||--o{ bundle_components : "appears in"
    services ||--o{ bundle_components : "appears in"
    order_items ||--o{ order_item_components : "snapshots"

    merchants {
        uuid merchant_id PK
        varchar business_name
        varchar email
        varchar password_hash
        time login_start_time
        varchar timezone
        varchar country_code
        varchar dial_code
        int token_version
        int failed_login_attempts
        timestamptz locked_until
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
        boolean is_tracking
        decimal geofence_latitude
        decimal geofence_longitude
        int geofence_radius_m
        boolean is_outside_geofence
        timestamptz geofence_alerted_at
        int token_version
        int failed_login_attempts
        timestamptz locked_until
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

    geofence_events {
        uuid event_id PK
        uuid employee_id FK
        decimal latitude
        decimal longitude
        int distance_m
        int radius_m
        timestamptz started_at
        timestamptz returned_at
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

    services {
        uuid service_id PK
        uuid merchant_id FK
        varchar service_name
        varchar category
        text description
        decimal price
        int duration_minutes
        boolean is_active
        timestamptz created_at
        timestamptz last_updated
    }

    bundles {
        uuid bundle_id PK
        uuid merchant_id FK
        varchar bundle_name
        varchar category
        text description
        varchar pricing_mode
        decimal discount_percent
        decimal discount_flat
        decimal fixed_price
        boolean is_active
        timestamptz created_at
        timestamptz last_updated
    }

    bundle_components {
        uuid bundle_component_id PK
        uuid bundle_id FK
        varchar item_kind
        uuid product_id FK
        uuid service_id FK
        int quantity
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
        text remarks
        timestamptz created_at
        timestamptz updated_at
    }

    order_items {
        uuid order_item_id PK
        uuid order_id FK
        varchar item_kind
        uuid product_id FK
        uuid service_id FK
        uuid bundle_id FK
        varchar item_name
        int quantity
        decimal unit_price
        decimal list_price
    }

    order_item_components {
        uuid order_item_component_id PK
        uuid order_item_id FK
        varchar item_kind
        uuid product_id
        uuid service_id
        varchar item_name
        int quantity
        decimal unit_price
    }

    order_status_log {
        uuid log_id PK
        uuid order_id FK
        varchar old_status
        varchar new_status
        varchar changed_by
        timestamptz created_at
    }

    audit_log {
        uuid audit_id PK
        uuid actor_id
        text actor_role
        text actor_label
        uuid merchant_id FK
        text action
        text entity_type
        uuid entity_id
        text entity_label
        jsonb details
        text ip_address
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
10. **Catalogue Kinds:** an order line is a product, a service or a bundle.
    Only products move stock; services have none, and a bundle moves stock for
    each product it contains. Every line snapshots its name and price, so
    history stays readable after a catalogue change.
11. **Bundle Pricing** is derived from components at read time, in integer
    paise. `bundle_pricing_complete` guarantees the column matching
    `pricing_mode` is the one populated.
12. **Token Revocation:** every account carries a `token_version` embedded in
    its JWTs. Changing a password, resetting one, or suspending a salesman
    bumps it, which invalidates every token issued before that point.
    Reactivating does not bump — there is nothing to invalidate, and it would
    sign out someone who was just restored.
13. **Login Throttling:** five free attempts per account, then `locked_until`
    grows from 30 seconds to a 15-minute ceiling and expires on its own.
    Deliberately soft: a hard lock would let anyone who knows a merchant email
    shut them out permanently.
14. **Audit Trail:** destructive and security-relevant merchant actions write
    to `audit_log` in the same transaction, scoped to the merchant, and never
    containing a credential.
