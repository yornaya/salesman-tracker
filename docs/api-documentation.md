# API Documentation

Base URL: `http://localhost:5000/api`

## Authentication

All protected endpoints require a Bearer token in the `Authorization` header:

```
Authorization: Bearer <token>
```

The **Android app** sends this header directly, holding its token in the
Android Keystore.

The **merchant website** does not. Its token lives in an HttpOnly cookie that
page JavaScript cannot read, and the browser calls the site's own
`/api/backend/*` routes, which attach the header server-side. Every path and
payload below is identical either way — only who adds the header differs. See
[architecture-and-explanation.md](architecture-and-explanation.md) for why.

### Merchant Auth

| Method | Endpoint                          | Auth      | Description                  |
|--------|-----------------------------------|-----------|------------------------------|
| GET    | `/api/auth/countries`             | —         | Countries a merchant may register under |
| POST   | `/api/auth/merchant/register`     | —         | Register a new merchant      |
| POST   | `/api/auth/merchant/login`        | —         | Merchant login               |
| PATCH  | `/api/auth/merchant/password`     | Merchant  | Change own password; returns a replacement token |

### Employee Auth

| Method | Endpoint                          | Auth      | Description                          |
|--------|-----------------------------------|-----------|--------------------------------------|
| POST   | `/api/auth/employee/login`        | —         | Employee login                       |
| PATCH  | `/api/auth/employee/password`     | Employee  | Change own password                  |
| PUT    | `/api/auth/employee/profile`      | Employee  | Update own name / phone (not region) |

### Sockets

| Method | Endpoint                     | Auth                | Description                                  |
|--------|------------------------------|---------------------|----------------------------------------------|
| POST   | `/api/auth/socket-token`     | Merchant + Employee | 60-second token for the Socket.io handshake  |

### Employees

| Method | Endpoint                                | Auth     | Description                     |
|--------|-----------------------------------------|----------|---------------------------------|
| POST   | `/api/employees`                        | Merchant | Create an employee, optionally with a working area |
| GET    | `/api/employees`                        | Merchant | List employees                  |
| GET    | `/api/employees/locations`              | Merchant | Latest location per salesman    |
| GET    | `/api/employees/:id`                    | Merchant | Get one employee                |
| PUT    | `/api/employees/:id`                    | Merchant | Update name / phone / region / geofence |
| PATCH  | `/api/employees/:id/status`             | Merchant | Activate or suspend (suspending ends their sessions) |
| DELETE | `/api/employees/:id`                    | Merchant | Delete an employee              |
| POST   | `/api/employees/:id/reset-password`     | Merchant | Issue a new password and sign them out everywhere |

### Clients

| Method | Endpoint                    | Auth                | Description                       |
|--------|-----------------------------|---------------------|-----------------------------------|
| GET    | `/api/clients`              | Merchant + Employee | List clients (employees: active only) |
| GET    | `/api/clients/:id`          | Merchant + Employee | Get one client                    |
| POST   | `/api/clients`              | Merchant            | Add a client (multipart)          |
| PUT    | `/api/clients/:id`          | Merchant            | Update a client (multipart)       |
| PATCH  | `/api/clients/:id/status`   | Merchant            | Archive or restore                |
| DELETE | `/api/clients/:id`          | Merchant            | Delete (only when it has no orders) |

### Catalogue — Inventory

| Method | Endpoint               | Auth                | Description        |
|--------|------------------------|---------------------|--------------------|
| GET    | `/api/inventory`       | Merchant + Employee | List products      |
| GET    | `/api/inventory/:id`   | Merchant + Employee | Get one product    |
| POST   | `/api/inventory`       | Merchant            | Create a product   |
| PUT    | `/api/inventory/:id`   | Merchant            | Update a product   |
| DELETE | `/api/inventory/:id`   | Merchant            | Delete a product   |

### Catalogue — Services

Labour, not stock: a service can be sold any number of times.

| Method | Endpoint                    | Auth                | Description         |
|--------|-----------------------------|---------------------|---------------------|
| GET    | `/api/services`             | Merchant + Employee | List services       |
| GET    | `/api/services/:id`         | Merchant + Employee | Get one service     |
| POST   | `/api/services`             | Merchant            | Create a service    |
| PUT    | `/api/services/:id`         | Merchant            | Update a service    |
| PATCH  | `/api/services/:id/status`  | Merchant            | Archive or restore  |
| DELETE | `/api/services/:id`         | Merchant            | Delete a service    |

### Catalogue — Bundles

A kit of products and services sold together at a discount.

| Method | Endpoint                    | Auth                | Description                   |
|--------|-----------------------------|---------------------|-------------------------------|
| GET    | `/api/bundles`              | Merchant + Employee | List bundles with pricing     |
| GET    | `/api/bundles/:id`          | Merchant + Employee | One bundle with its components |
| POST   | `/api/bundles`              | Merchant            | Create a bundle               |
| PUT    | `/api/bundles/:id`          | Merchant            | Update a bundle               |
| PATCH  | `/api/bundles/:id/status`   | Merchant            | Archive or restore            |
| DELETE | `/api/bundles/:id`          | Merchant            | Delete a bundle               |

### Catalogue — Combined

| Method | Endpoint          | Auth                | Description                                   |
|--------|-------------------|---------------------|-----------------------------------------------|
| GET    | `/api/catalog`    | Merchant + Employee | Products, services and bundles in one read — what the app's order screen uses |

### Orders

| Method | Endpoint                    | Auth                | Description                          |
|--------|-----------------------------|---------------------|--------------------------------------|
| POST   | `/api/orders`               | Employee            | Place an order (max 200 lines)       |
| GET    | `/api/orders/my-orders`     | Employee            | List own orders                      |
| GET    | `/api/orders/my-stats`      | Employee            | Own order counts and values          |
| GET    | `/api/orders`               | Merchant            | List orders                          |
| GET    | `/api/orders/stats`         | Merchant            | Order counts for the dashboard       |
| GET    | `/api/orders/:id`           | Merchant + Employee | Order detail with status timeline    |
| PATCH  | `/api/orders/:id/status`    | Merchant            | Change status (whitelisted); cancelling restocks |
| PUT    | `/api/orders/:id`           | Merchant            | Edit a pending/confirmed order       |
| DELETE | `/api/orders/:id`           | Merchant            | Delete a delivered/cancelled order   |

### Locations

| Method | Endpoint                          | Auth                | Description                   |
|--------|-----------------------------------|---------------------|-------------------------------|
| POST   | `/api/locations`                  | Employee            | Report one location           |
| POST   | `/api/locations/batch`            | Employee            | Report an offline batch (max 200) |
| PATCH  | `/api/locations/tracking`         | Employee            | Start or stop tracking        |
| GET    | `/api/locations/recent`           | Merchant            | Recent pings across the team  |
| GET    | `/api/locations/summary`          | Merchant            | Per-salesman ping summary     |
| GET    | `/api/locations/geofence-events`  | Merchant            | Working-area crossings        |
| GET    | `/api/locations/:employeeId`      | Merchant + Employee | Location history              |

### Audit

| Method | Endpoint                | Auth     | Description                              |
|--------|-------------------------|----------|------------------------------------------|
| GET    | `/api/audit`            | Merchant | This merchant's audit trail, newest first |
| GET    | `/api/audit/actions`    | Merchant | The action vocabulary, for a filter       |

### Files

| Method | Endpoint         | Auth      | Description                                       |
|--------|------------------|-----------|---------------------------------------------------|
| GET    | `/uploads/*`     | Signature | Storefront photo. The signature is in the URL, so an `<img>` tag needs no header — and it expires after 24 hours |

---

## Request limits

| Limit | Value | Response when exceeded |
|---|---|---|
| JSON body | 256 KB | `413` |
| Malformed JSON | — | `400` |
| Order lines | 200 | `400` |
| Line quantity | 1–100,000 | `400` |
| Bundle components | 100 | `400` |
| Location batch | 200 | `400` |
| Remarks | 500 characters | `400` |
| Uploaded image | 5 MB, JPEG (checked by magic bytes) | `400` |
| Page size | clamped to 200 | — |

## Rate limits

| Scope | Limit | Keyed by |
|---|---|---|
| General API | 600 / 15 min | Verified account identity, falling back to IP |
| Auth endpoints | 10 / 15 min | IP |
| Per-account login | 5 free attempts, then 30 s doubling to 15 min | The account being targeted |

A throttled login returns `429` with `code: "ACCOUNT_THROTTLED"`.

## Error codes

| `code` | Meaning |
|---|---|
| `NO_TOKEN` | No `Authorization` header |
| `TOKEN_EXPIRED` | Valid signature, past its expiry |
| `TOKEN_INVALID` | Bad signature or wrong role |
| `TOKEN_REVOKED` | Password changed, reset, or account suspended since the token was issued |
| `TOKEN_WRONG_SCOPE` | A socket token used on an HTTP route |
| `ACCOUNT_NOT_FOUND` | The account behind the token no longer exists |
| `ACCOUNT_SUSPENDED` | Salesman is suspended |
| `ACCOUNT_THROTTLED` | Too many failed logins for this account |
| `LINK_EXPIRED` / `LINK_MISMATCH` / `LINK_UNSIGNED` | Image URL problems |

---

## Merchant Register

**POST** `/api/auth/merchant/register`

Creates a new merchant account.

### Request Body

```json
{
  "businessName": "My Store",
  "email": "owner@mystore.com",
  "password": "securepassword",
  "loginStartTime": "08:00",
  "countryCode": "IN",
  "timezone": "Asia/Kolkata"
}
```

`countryCode` is an ISO-3166-1 alpha-2 code from `GET /api/auth/countries`
(defaults to `IN`). It fixes the dial code prefixed to every phone number stored
under this merchant — the dial code itself is derived server-side and is never
read from the request.

### Response (201)

```json
{
  "message": "Merchant account created successfully.",
  "token": "eyJhbGci...",
  "merchant": {
    "id": "uuid",
    "businessName": "My Store",
    "email": "owner@mystore.com",
    "loginStartTime": "08:00:00"
  }
}
```

---

## Merchant Login

**POST** `/api/auth/merchant/login`

### Request Body

```json
{
  "email": "owner@mystore.com",
  "password": "securepassword"
}
```

### Response (200)

```json
{
  "message": "Login successful.",
  "token": "eyJhbGci...",
  "merchant": { ... }
}
```

---

## Employee Login

**POST** `/api/auth/employee/login`

The time restriction is checked server-side — if the current time (in the
merchant's configured `timezone`) is before their `login_start_time`, the request
is rejected.

The account status is only revealed *after* the password is verified, so an
invalid password and a suspended account cannot be told apart without valid
credentials.

### Request Body

A phone number belongs to exactly one salesman platform-wide (migration 015),
so the number and password are the whole credential. `employeeCode` is not
part of signing in — it is how a merchant refers to a salesman on the roster,
printed where anyone can read it, which makes it a poor secret. An
`employeeCode` sent in the body is ignored rather than rejected, so an older
app build in the field still signs in.

```json
{
  "phoneNumber": "+919876543210",
  "password": "generated-password"
}
```

### Response (200)

```json
{
  "message": "Login successful.",
  "token": "eyJhbGci...",
  "employee": {
    "id": "uuid",
    "name": "Rahul Sharma",
    "phoneNumber": "+919876543210",
    "employeeCode": "SLM-A3F8K2",
    "assignedRegion": "North District"
  }
}
```

### Error (401 — bad credentials)

```json
{
  "error": "Invalid phone number or password."
}
```

### Error (403 — time restriction)

```json
{
  "error": "Login not allowed before 08:00:00.",
  "loginStartTime": "08:00:00"
}
```

---

## Employees (Merchant only)

### Create Employee

**POST** `/api/employees`

Auto-generates an employee code and a secure password. The password is 14
characters from a 58-symbol alphabet drawn with `crypto.randomInt` — 82 bits —
and is shown once, in this response, never again.

`phoneNumber` is a national number; the country comes from the merchant's own
record. It must not already belong to a salesman *anywhere on the platform*
(migration 015).

#### Request Body

```json
{
  "name": "Rahul Sharma",
  "phoneNumber": "+919876543210",
  "assignedRegion": "North District"
}
```

#### Response (201)

```json
{
  "message": "Employee created successfully.",
  "employee": {
    "id": "uuid",
    "name": "Rahul Sharma",
    "phoneNumber": "+919876543210",
    "employeeCode": "SLM-A3F8K2",
    "assignedRegion": "North District",
    "status": "active"
  },
  "credentials": {
    "password": "xY9#kP2$mN"
  }
}
```

#### Error (409 — the number is taken)

Returned whether the number belongs to one of your own salesmen or to another
merchant's. The message is identical in both cases on purpose: saying *which*
business already holds a number would turn this endpoint into a way to probe
other merchants' rosters.

```json
{
  "error": "This phone number is already registered to a salesman."
}
```

The same 409 comes back from `PUT /api/employees/:id` when an edit would move a
salesman onto a number someone else holds. A unique constraint backs both, so
two merchants submitting the same number at the same moment get one 201 and one
409 rather than a duplicate.

### List Employees

**GET** `/api/employees`

Supports server-side pagination.

#### Query Parameters

| Parameter | Type   | Default | Description                            |
|-----------|--------|---------|----------------------------------------|
| `page`    | number | 1       | Page number (1-based)                  |
| `limit`   | number | 50      | Items per page (max 200)               |

#### Paginated Response (when `page` or `limit` provided)

```json
{
  "employees": [ ... ],
  "total": 42,
  "page": 1,
  "limit": 10,
  "totalPages": 5
}
```

#### Non-paginated Response (no query params — backward compatible)

```json
{
  "employees": [ ... ]
}
```

### Update Employee Status

**PATCH** `/api/employees/:id/status`

Only two values are accepted — the `CHECK` constraint on `employees.status`
allows `active` and `suspended`, nothing else.

```json
{ "status": "suspended" }
```

Suspension takes effect on the employee's next request: the auth middleware
answers **403** with `code: "ACCOUNT_SUSPENDED"`, which the mobile app turns into
a forced logout.

### Get Latest Locations

**GET** `/api/employees/locations`

Returns the latest location for each active employee — used for the merchant map dashboard.

```json
{
  "locations": [
    {
      "employee_id": "uuid",
      "name": "Rahul Sharma",
      "phone_number": "+919876543210",
      "status": "active",
      "latitude": "28.6123456",
      "longitude": "77.2345678",
      "last_location_time": "2024-03-15T10:30:00.000Z"
    }
  ]
}
```

---

## Inventory

### List Products (Merchant + Employee)

**GET** `/api/inventory`

Supports server-side pagination.

#### Query Parameters

| Parameter | Type   | Default | Description                            |
|-----------|--------|---------|----------------------------------------|
| `page`    | number | 1       | Page number (1-based)                  |
| `limit`   | number | 50      | Items per page (max 200)               |

#### Paginated Response (when `page` or `limit` provided)

```json
{
  "products": [
    {
      "product_id": "uuid",
      "merchant_id": "uuid",
      "product_name": "Coca-Cola 250ml",
      "category": "Beverages",
      "quantity_available": 150,
      "price": "20.00",
      "last_updated": "2024-03-15T10:00:00.000Z"
    }
  ],
  "total": 42,
  "page": 1,
  "limit": 10,
  "totalPages": 5
}
```

#### Non-paginated Response (no query params — backward compatible)

```json
{
  "products": [ ... ]
}
```

### Create Product (Merchant only)

**POST** `/api/inventory`

```json
{
  "productName": "Coca-Cola 250ml",
  "category": "Beverages",
  "quantityAvailable": 150,
  "price": 20.00
}
```

### Update Product (Merchant only)

**PUT** `/api/inventory/:id`

### Delete Product (Merchant only)

**DELETE** `/api/inventory/:id`

---

## Orders

### Place Order (Employee)

**POST** `/api/orders`

This endpoint **atomically** deducts inventory and creates the order with all
items in a single database transaction. `unit_price` and `item_name` are
snapshotted from the catalogue at the moment the order is placed, so the line
stays readable after a catalogue change.

If any item has insufficient stock the whole transaction rolls back and the
response is **400** with `Insufficient stock for "<product>". Available: N`.

#### Request Body

A line is a **product**, a **service** or a **bundle**. Use `kind` + `id`:

```json
{
  "clientId": "uuid-of-a-client-in-the-merchants-book",
  "remarks": "Deliver before noon",
  "items": [
    { "kind": "product", "id": "uuid-1", "quantity": 10 },
    { "kind": "service", "id": "uuid-2", "quantity": 1 },
    { "kind": "bundle",  "id": "uuid-3", "quantity": 2 }
  ]
}
```

The original product-only shape is still accepted, so older app builds keep
working:

```json
{ "items": [ { "productId": "uuid-1", "quantity": 10 } ] }
```

Only products move stock. A service has none; a bundle deducts stock for each
product it contains, multiplied by the line quantity. A bundle line also
snapshots its components into `order_item_components`, so the order still
reads correctly after the bundle is edited or deleted.

`remarks` is optional and capped at 500 characters.

| Limit | Value |
|---|---|
| Lines per order | 200 |
| Quantity per line | 1–100,000 |

Both are rejected with **400**. The quantity ceiling exists because the column
is an `INT`: without it, a large enough value overflowed into a 500 rather
than a refusal.

Salesmen cannot type client details. `clientId` must name an **active** client
belonging to the salesman's own merchant; the lookup is merchant-scoped, so
another merchant's client returns 404. Client name, contact and address come
back on the response (and on every order read) via a join.

| Code | Meaning |
|------|---------|
| 400  | No `clientId`, a malformed one, or the client is archived |
| 404  | No such client for this merchant |

#### Response (201)

```json
{
  "message": "Order placed successfully.",
  "order": {
    "order_id": "uuid",
    "employee_id": "uuid",
    "client_name": "Ramesh General Store",
    "client_contact": "+919811223344",
    "status": "pending",
    "created_at": "2024-03-15T10:30:00.000Z",
    "items": [
      {
        "order_item_id": "uuid",
        "product_id": "uuid-1",
        "product_name": "Coca-Cola 250ml",
        "quantity": 10,
        "unit_price": "20.00"
      }
    ]
  }
}
```

### List Orders (Merchant)

**GET** `/api/orders`

Supports server-side pagination and status filtering.

#### Query Parameters

| Parameter | Type   | Default  | Description                            |
|-----------|--------|----------|----------------------------------------|
| `page`    | number | 1        | Page number (1-based)                  |
| `limit`   | number | 50       | Items per page (max 200)               |
| `status`  | string | `all`    | Filter by status (`pending`, `confirmed`, `shipped`, `delivered`, `cancelled`, or `all`) |
| `search`  | string | —        | Matches order ID (partial), salesman name, or client name |

`status=all` (or no filter) returns **every** order including cancelled ones, so
the paginated `total` always agrees with the unpaginated list and with
`GET /api/orders/stats` → `total`. Use `GET /api/orders/stats` → `active` for a
cancelled-excluded count.

#### Paginated Response (when `page`, `limit`, or `status` provided)

```json
{
  "orders": [ ... ],
  "total": 42,
  "page": 1,
  "limit": 10,
  "totalPages": 5
}
```

#### Non-paginated Response (no query params — backward compatible)

```json
{
  "orders": [ ... ]
}
```

### List My Orders (Employee)

**GET** `/api/orders/my-orders`

Optional `search` query parameter matches order ID (partial) or client name.

## Locations

### Report Location (Employee)

**POST** `/api/locations`

```json
{
  "latitude": 28.6123456,
  "longitude": 77.2345678
}
```

### Batch Report (Employee)

**POST** `/api/locations/batch`

```json
{
  "locations": [
    { "latitude": 28.6123456, "longitude": 77.2345678 },
    { "latitude": 28.6244567, "longitude": 77.2456789 }
  ]
}
```

### Get Recent Pings (Merchant Dashboard)

**GET** `/api/locations/recent`

Returns the most recent location pings for the merchant's employees.

#### Query Parameters

| Parameter | Type   | Default | Description                            |
|-----------|--------|---------|----------------------------------------|
| `page`    | number | 1       | Page number (1-based)                  |
| `limit`   | number | 50      | Items per page (max 200)               |

#### Paginated Response

```json
{
  "pings": [
    {
      "log_id": "uuid",
      "employee_id": "uuid",
      "name": "Rahul Sharma",
      "latitude": "28.6123456",
      "longitude": "77.2345678",
      "timestamp": "2024-03-15T10:30:00.000Z"
    }
  ],
  "total": 150,
  "page": 1,
  "limit": 25,
  "totalPages": 6
}
```

### Get Location History

**GET** `/api/locations/:employeeId?limit=100&offset=0&from=2024-01-01&to=2024-12-31`

---

## Change Password

**PATCH** `/api/auth/merchant/password` (merchant token)
**PATCH** `/api/auth/employee/password` (employee token)

Both verify `currentPassword` before applying the change, and both sit behind the
strict auth rate limiter rather than the general API budget.

### Request Body

```json
{
  "currentPassword": "old-password",
  "newPassword": "new-password"
}
```

`newPassword` must be at least **8 characters** — the same minimum the web and
mobile clients enforce.

### Response (200)

```json
{ "message": "Password updated successfully." }
```

### Errors

| Code | Meaning |
|------|---------|
| 400  | `newPassword` shorter than 8 characters |
| 401  | `currentPassword` is wrong |

---

## Update Own Profile (Employee)

**PUT** `/api/auth/employee/profile`

Employees may change their own name and phone number. `assignedRegion` is set by
the merchant and cannot be changed here.

### Request Body

Both fields are optional; send only what changes.

```json
{
  "name": "Rahul S. Sharma",
  "phoneNumber": "+919876500000"
}
```

### Response (200)

```json
{
  "message": "Profile updated.",
  "employee": {
    "id": "uuid",
    "name": "Rahul S. Sharma",
    "phoneNumber": "+919876500000",
    "employeeCode": "SLM-A3F8K2",
    "assignedRegion": "North District"
  }
}
```

### Error (409)

Only a clash *within the same merchant* is a conflict — another merchant's
employee may hold the same number.

```json
{ "error": "Phone number already in use by another employee." }
```

---

## Get Employee (Merchant only)

**GET** `/api/employees/:id`

Returns 404 if the employee belongs to a different merchant. The password hash
and FCM token are never included.

### Response (200)

```json
{
  "employee": {
    "employee_id": "uuid",
    "merchant_id": "uuid",
    "name": "Rahul Sharma",
    "phone_number": "+919876543210",
    "employee_code": "SLM-A3F8K2",
    "status": "active",
    "assigned_region": "North District",
    "created_at": "2026-07-01T09:00:00.000Z"
  }
}
```

---

## Update Employee (Merchant only)

**PUT** `/api/employees/:id`

### Request Body

All fields optional.

```json
{
  "name": "Rahul Sharma",
  "phoneNumber": "+919876543210",
  "assignedRegion": "South District"
}
```

### Response (200)

```json
{ "message": "Employee updated.", "employee": { "...": "..." } }
```

| Code | Meaning |
|------|---------|
| 404  | No such employee for this merchant |
| 409  | Phone number already used by another of *your* employees |

---

## Delete Employee (Merchant only)

**DELETE** `/api/employees/:id`

Cascades to the employee's `location_logs` and `orders`.

```json
{ "message": "Employee deleted." }
```

---

## Reset Employee Password (Merchant only)

**POST** `/api/employees/:id/reset-password`

Generates a new random password, stores only its hash, and returns the plaintext
once so the merchant can hand it over.

### Response (200)

```json
{
  "message": "Password reset successfully.",
  "credentials": { "password": "Xk7p@2mQr9" }
}
```

---

## Get Product (Merchant + Employee)

**GET** `/api/inventory/:id`

Scoped to the caller's merchant; 404 otherwise.

```json
{
  "product": {
    "product_id": "uuid",
    "merchant_id": "uuid",
    "product_name": "Coca-Cola 250ml",
    "category": "Beverages",
    "quantity_available": 90,
    "price": "20.00",
    "last_updated": "2026-07-26T09:12:00.000Z"
  }
}
```

---

## Get Order (Merchant + Employee)

**GET** `/api/orders/:id`

Merchants see any order placed by one of their employees; an employee sees only
their own. Includes the line items and the full status timeline.

### Response (200)

```json
{
  "order": {
    "order_id": "uuid",
    "employee_id": "uuid",
    "employee_name": "Rahul Sharma",
    "client_name": "Ramesh General Store",
    "client_contact": "+919811223344",
    "client_address": "12 MG Road",
    "status": "shipped",
    "created_at": "2026-07-26T09:00:00.000Z",
    "updated_at": "2026-07-26T11:30:00.000Z",
    "items": [
      {
        "order_item_id": "uuid",
        "product_id": "uuid",
        "product_name": "Coca-Cola 250ml",
        "quantity": 10,
        "unit_price": "20.00"
      }
    ],
    "statusHistory": [
      {
        "log_id": "uuid",
        "old_status": "pending",
        "new_status": "confirmed",
        "changed_by": "merchant",
        "created_at": "2026-07-26T10:00:00.000Z"
      }
    ]
  }
}
```

`product_name` falls back to the snapshot stored on the order line if the product
has since been deleted from the catalogue.

---

## My Order Stats (Employee)

**GET** `/api/orders/my-stats`

Counts and rupee values for the signed-in salesman. Cancelled orders are excluded.

### Response (200)

```json
{
  "today": 3,
  "week": 14,
  "month": 52,
  "todayValue": 4200,
  "weekValue": 19800,
  "monthValue": 73500
}
```

---

## Order Counts (Merchant)

**GET** `/api/orders/stats`

Counts for the dashboard cards, so the client doesn't have to fetch every order
just to call `.length` on the result.

### Response (200)

```json
{
  "total": 412,
  "active": 389
}
```

`active` excludes cancelled orders; `total` counts everything.

---

## Update Order (Merchant only)

**PUT** `/api/orders/:id`

Edits a **pending or confirmed** order. Client details are managed on the
clients resource — the only client change possible here is reassigning the order
to a different `clientId`. Client details and the item list are
changed in a single transaction — if any product lookup or stock check fails,
nothing at all is written.

Omit `items` to leave the line items untouched. Sending `items` replaces the list
wholesale: every old line's quantity is returned to stock, then the new
quantities are reserved. An empty array is rejected.

### Request Body

```json
{
  "clientId": "uuid-of-another-client",
  "items": [
    { "productId": "uuid", "quantity": 15 }
  ]
}
```

### Response (200)

```json
{ "message": "Order updated.", "order": { "...": "..." } }
```

### Errors

| Code | Meaning |
|------|---------|
| 400  | Order not found, or not in `pending`/`confirmed` |
| 400  | `Insufficient stock for "<product>". Available: N` — nothing was changed |

---

## Delete Order (Merchant only)

**DELETE** `/api/orders/:id`

Only **delivered** or **cancelled** orders can be deleted.

No stock adjustment is made: cancelling already returned the stock, and a
delivered order legitimately consumed it.

### Response (200)

```json
{ "message": "Order deleted." }
```

### Error (400)

```json
{
  "error": "Order not found or cannot be deleted (only delivered/cancelled orders can be deleted)."
}
```

---

## Update Order Status (Merchant only)

**PATCH** `/api/orders/:id/status`

Transitions are whitelisted:

| From | Allowed next |
|------|--------------|
| `pending`   | `confirmed`, `shipped`, `cancelled` |
| `confirmed` | `shipped`, `cancelled` |
| `shipped`   | `delivered`, `cancelled` |
| `delivered` | — terminal |
| `cancelled` | — terminal |

Moving an order to `cancelled` returns every line item's quantity to stock, in
the same transaction as the status change. Because `cancelled` is terminal, this
can happen at most once per order.

### Request Body

```json
{ "status": "confirmed" }
```

### Response (200)

```json
{ "message": "Order status updated.", "order": { "...": "..." } }
```

### Error (400 — illegal transition)

```json
{
  "error": "Cannot change status from delivered to pending. Allowed: ."
}
```

---

## Clients

The merchant curates a list of vetted client shops. Salesmen read this list to
pick a client when placing an order and to see them on their map, but cannot
create, edit or delete entries — the write endpoints reject an employee token.

### List Clients (Merchant + Employee)

**GET** `/api/clients`

| Parameter | Type   | Default | Description                                    |
|-----------|--------|---------|------------------------------------------------|
| `page`    | number | 1       | Page number (1-based)                          |
| `limit`   | number | 50      | Items per page (max 200)                       |
| `search`  | string | —       | Matches business name, phone or address        |
| `status`  | string | —       | Merchants only: `active` to hide archived ones |

An **employee** token always receives active clients only — archived clients are
filtered out in SQL, so a salesman can never order from one. A **merchant** sees
archived clients too, because their order history still refers to them.

#### Response (200)

```json
{
  "clients": [
    {
      "client_id": "uuid",
      "merchant_id": "uuid",
      "business_name": "Ramesh General Store",
      "phone_number": "+919811223344",
      "latitude": 28.6139,
      "longitude": 77.209,
      "address": "12 MG Road",
      "image_path": "clients/cadf87fc….jpg",
      "imageUrl": "/uploads/clients/cadf87fc….jpg",
      "is_active": true,
      "created_at": "2026-07-26T22:33:02.413Z",
      "updated_at": "2026-07-26T22:33:02.413Z"
    }
  ]
}
```

`latitude` / `longitude` are numbers, not the strings Postgres returns for
`DECIMAL`. `imageUrl` is relative to the **API origin**, not `/api` — with a base
of `http://localhost:5000/api` the full URL is
`http://localhost:5000/uploads/clients/….jpg`. It is `null` when no photo was
uploaded.

### Get Client (Merchant + Employee)

**GET** `/api/clients/:id`

Scoped to the caller's merchant; 404 otherwise.

### Create Client (Merchant only)

**POST** `/api/clients`

`multipart/form-data`, because of the storefront photo.

| Field          | Required | Notes |
|----------------|----------|-------|
| `businessName` | yes      | max 255 chars |
| `phoneNumber`  | yes      | **national** number — the merchant's dial code is prefixed server-side |
| `latitude`     | yes      | −90…90, from the map picker |
| `longitude`    | yes      | −180…180 |
| `address`      | no       | free-text label for the pin, max 500 chars |
| `image`        | no       | JPEG, max 5 MB |

The image is validated by its **magic bytes**, not its `Content-Type` — a file
that merely claims to be `image/jpeg` is rejected with 400. Stored filenames are
32 random hex characters, so a URL cannot be guessed from the client id or name.

#### Response (201)

```json
{ "message": "Client created.", "client": { "...": "..." } }
```

#### Errors

| Code | Meaning |
|------|---------|
| 400  | Missing/invalid field, non-JPEG upload, or a file over 5 MB |
| 400  | Phone number wrong length for the merchant's country |
| 409  | Another client of *this* merchant already uses that phone number |

### Update Client (Merchant only)

**PUT** `/api/clients/:id`

Same `multipart/form-data` fields, all optional. Supplying a new `image`
replaces the old one and deletes the previous file once the row is committed.

### Archive / Restore (Merchant only)

**PATCH** `/api/clients/:id/status`

```json
{ "isActive": false }
```

Archiving is how a merchant retires a client that already has orders: it
vanishes from the salesman's picker and can no longer receive new orders, while
its existing orders keep resolving.

### Delete Client (Merchant only)

**DELETE** `/api/clients/:id`

Only possible when the client has **no orders**. `orders.client_id` is
`ON DELETE RESTRICT` and an order stores no copy of the client's details, so
deleting one would leave its orders with nothing to show.

#### Error (409 — has orders)

```json
{
  "error": "This client has 3 orders and cannot be deleted. Archive them instead to hide them from salesmen while keeping the order history.",
  "orderCount": 3,
  "canArchive": true
}
```

Deleting a client also removes its storefront image from disk.

### Storefront images

Uploaded photos are served as static files from `/uploads/...` on the API
origin. They are not behind the JWT: an `<img>` tag cannot send an
`Authorization` header, so access rests on the unguessable random filename
instead. Files are written to `UPLOAD_DIR` (default `/app/uploads`), which the
compose files back with a named volume — without it, every image would vanish
on the next container rebuild.

This is single-host storage. Running more than one backend replica needs object
storage instead; `backend-server/src/utils/storage.js` is the only module that
would change.

---

---

## Socket Token

**POST** `/api/auth/socket-token` — merchant or employee.

A Socket.io handshake needs its credential in JavaScript, which is exactly what
the merchant site's HttpOnly cookie prevents for the real token. This issues a
narrow substitute instead.

### Response (200)

```json
{ "token": "eyJhbGciOi..." }
```

Valid for **60 seconds**, and carries `scope: "socket"`. Every HTTP route
refuses it with `401 TOKEN_WRONG_SCOPE`, and the Socket.io handshake refuses
anything *without* the scope — so an ordinary access token cannot open a socket
either. It carries the account's `tokenVersion`, so revocation still applies.

### Handshake

```js
const socket = io(API_ORIGIN, { auth: { token } });
socket.emit('join-merchant', merchantId);   // merchants only, own id only
```

Server events: `location:update`, `tracking:stopped`, `geofence:breach`,
`geofence:returned`.

---

## Services

### List Services

**GET** `/api/services` — merchant or employee.

Query: `page`, `limit`, `search`, `sortBy` (`service_name`, `category`,
`price`, `last_updated`), `sortDir`. Employees only ever see active services.

Results are always grouped by category — the grouping column leads the
`ORDER BY`, and any other sort orders rows *within* their category.

```json
{
  "services": [
    {
      "service_id": "uuid",
      "service_name": "Laptop screen replacement",
      "category": "Repair",
      "description": "Includes panel fitting and testing",
      "price": "2500.00",
      "duration_minutes": 90,
      "is_active": true
    }
  ],
  "total": 12, "page": 1, "limit": 10, "totalPages": 2,
  "sortBy": "service_name", "sortDir": "asc"
}
```

### Create / Update Service

**POST** `/api/services` · **PUT** `/api/services/:id` — merchant only.

```json
{
  "serviceName": "Laptop screen replacement",
  "category": "Repair",
  "description": "Includes panel fitting and testing",
  "price": 2500,
  "durationMinutes": 90
}
```

### Archive / Restore

**PATCH** `/api/services/:id/status` — `{ "isActive": false }`.

Archiving hides a service from salesmen while keeping order history intact.

### Delete Service

**DELETE** `/api/services/:id` — merchant only.

| Code | Meaning |
|------|---------|
| 409  | The service is inside one or more bundles — the response names them |
| 409  | The service appears on existing orders — archive it instead |

---

## Bundles

### List Bundles

**GET** `/api/bundles` — merchant or employee.

Query: `page`, `limit`, `search`, `sortBy` (`bundle_name`, `category`,
`price`, `buildable`), `sortDir`. Grouped by category like the rest of the
catalogue.

```json
{
  "bundles": [
    {
      "bundle_id": "uuid",
      "bundle_name": "Office Starter PC",
      "category": "Desktop",
      "pricing_mode": "discount_percent",
      "discount_percent": "10.00",
      "list_price": "45000.00",
      "price": "40500.00",
      "buildable": 3,
      "component_count": 5,
      "is_active": true
    }
  ],
  "total": 4, "page": 1, "limit": 10, "totalPages": 1
}
```

`price` is derived from the components at read time, so changing a part's price
changes every bundle containing it. `buildable` is how many complete bundles
current stock allows — the minimum over its product components. Services do not
limit it.

Money is compared in integer paise, in SQL and in JavaScript alike, so sorting
by price never disagrees with what is displayed.

### Get One Bundle

**GET** `/api/bundles/:id` — includes the component list.

```json
{
  "bundle": {
    "bundle_id": "uuid",
    "bundle_name": "Office Starter PC",
    "pricing_mode": "discount_percent",
    "discount_percent": "10.00",
    "list_price": "45000.00",
    "price": "40500.00",
    "components": [
      { "kind": "product", "id": "uuid", "name": "Intel i5 CPU", "quantity": 1, "unitPrice": "18000.00" },
      { "kind": "service", "id": "uuid", "name": "Assembly", "quantity": 1, "unitPrice": "1500.00" }
    ]
  }
}
```

### Create / Update Bundle

**POST** `/api/bundles` · **PUT** `/api/bundles/:id` — merchant only.

```json
{
  "bundleName": "Office Starter PC",
  "category": "Desktop",
  "pricingMode": "discount_percent",
  "discountPercent": 10,
  "components": [
    { "kind": "product", "id": "uuid-cpu", "quantity": 1 },
    { "kind": "service", "id": "uuid-assembly", "quantity": 1 }
  ]
}
```

`pricingMode` is one of `discount_percent`, `discount_flat` or `fixed_price`,
and the matching field (`discountPercent`, `discountFlat`, `fixedPrice`) must
be present — a database constraint enforces the same pairing.

| Limit | Value |
|---|---|
| Components | 1–100 |
| Quantity per component | 1–100,000 |

A component repeated in the same bundle is rejected with **400**.

---

## Combined Catalogue

**GET** `/api/catalog` — merchant or employee.

Everything sellable in one read, which is what the app's order screen uses
instead of three requests.

```json
{
  "products": [ { "id": "uuid", "kind": "product", "name": "...", "category": "...", "price": "...", "available": 12 } ],
  "services": [ { "id": "uuid", "kind": "service", "name": "...", "category": "...", "price": "..." } ],
  "bundles":  [ { "id": "uuid", "kind": "bundle",  "name": "...", "category": "...", "price": "...", "buildable": 3 } ]
}
```

Employees see only active entries.

---

## Geofence Events

**GET** `/api/locations/geofence-events` — merchant only.

Every crossing out of a salesman's working area. Open events (still outside)
have `returned_at: null`, and the dashboard uses them to keep a standing banner
up rather than a toast that can be missed.

```json
{
  "events": [
    {
      "event_id": "uuid",
      "employee_id": "uuid",
      "employee_name": "Rahul Sharma",
      "latitude": "22.5726000",
      "longitude": "88.3639000",
      "distance_m": 2400,
      "radius_m": 1000,
      "started_at": "2026-08-09T04:10:00.000Z",
      "returned_at": null
    }
  ]
}
```

Detection uses a haversine distance with hysteresis and a re-alert throttle, so
a salesman sitting on the boundary does not produce a stream of alerts.

---

## Tracking State

**PATCH** `/api/locations/tracking` — employee only.

```json
{ "isTracking": true }
```

Tells the server the salesman has started or stopped reporting, so their pin
leaves the merchant's map immediately rather than aging out.

---

## Audit Trail

### List Entries

**GET** `/api/audit` — merchant only.

Query: `page`, `limit`, `action` (must be a known action), `entityId`.

```json
{
  "entries": [
    {
      "audit_id": "uuid",
      "actor_id": "uuid",
      "actor_role": "merchant",
      "actor_label": "Vérité Technology",
      "action": "employee.reset_password",
      "entity_type": "employee",
      "entity_id": "uuid",
      "entity_label": "Rahul Sharma",
      "details": { "sessionsRevoked": true },
      "created_at": "2026-08-09T04:12:00.000Z"
    }
  ],
  "total": 37, "page": 1, "limit": 25, "totalPages": 2
}
```

Scoped to the calling merchant. Salesmen have no access at all. `details` never
contains a password, hash or token.

An unknown `action` is rejected with **400** rather than silently returning
everything.

### Action Vocabulary

**GET** `/api/audit/actions`

```json
{
  "actions": [
    "product.delete", "service.delete", "bundle.delete",
    "client.delete", "client.archive", "client.restore",
    "employee.create", "employee.delete", "employee.suspend",
    "employee.activate", "employee.reset_password",
    "order.delete", "merchant.password_change"
  ]
}
```

`merchant.password_reset` also appears, written by the operator script rather
than by a request.

---

## Storefront Images

**GET** `/uploads/<folder>/<name>.jpg?e=<expiry>&s=<signature>`

Served by the API, not the merchant site. The signature is part of the URL, so
an `<img>` tag needs no header — but it is bound to that exact path and expires
after **24 hours**, so a copied link stops working rather than lasting forever.

The URL comes back from the API as `imageUrl` on any client record; never
construct one by hand.

| Code | `code` | Meaning |
|------|--------|---------|
| 403  | `LINK_UNSIGNED` | No signature supplied |
| 403  | `LINK_EXPIRED`  | Past its expiry |
| 403  | `LINK_MISMATCH` | Signature does not match this path |
| 404  | — | Signature valid, file gone |

Responses carry `X-Content-Type-Options: nosniff`, `X-Robots-Tag: noindex`,
`Referrer-Policy: no-referrer` and `Cache-Control: private`.

Under `STORAGE_DRIVER=s3` the bytes come from a bucket instead of local disk;
the URL and its behaviour are identical.

---

## Health Check

**GET** `/api/health`

Returns **200** when the database is reachable and **503** when it is not.

```json
{
  "status": "ok",
  "database": "connected",
  "timestamp": "2026-07-26T10:00:00.000Z",
  "uptime": 12345,
  "environment": "production"
}
```

When degraded:

```json
{
  "status": "degraded",
  "database": "disconnected",
  "timestamp": "2026-07-26T10:00:00.000Z",
  "uptime": 12345,
  "environment": "production"
}
```

## Pagination

`GET /api/employees`, `/api/inventory`, `/api/orders` and `/api/locations/recent`
accept `page` and `limit` (and `search`, where noted). `limit` is clamped to
**1–200**, defaulting to 50.

When any of those params are supplied, the response is wrapped:

```json
{
  "orders": [],
  "total": 412,
  "page": 1,
  "limit": 10,
  "totalPages": 42
}
```

With no pagination params, the endpoints return the bare collection
(`{ "orders": [...] }`) for backward compatibility with the Android app.

## Error Response Format

```json
{
  "error": "Human-readable error message"
}
```

Authentication failures also carry a machine-readable `code`, so a client can
tell an expired session from a tampered token:

| `code` | Meaning |
|--------|---------|
| `NO_TOKEN`          | No `Authorization: Bearer …` header |
| `TOKEN_EXPIRED`     | Valid signature, past its expiry — sign in again |
| `TOKEN_INVALID`     | Malformed, tampered, or wrong role |
| `ACCOUNT_NOT_FOUND` | Token references a deleted account |
| `ACCOUNT_SUSPENDED` | Employee account is not `active` |

## Status Codes

| Code | Description                        |
|------|------------------------------------|
| 200  | Success                            |
| 201  | Created                            |
| 400  | Bad request (missing/invalid data) |
| 401  | Unauthorized (no/invalid token)    |
| 403  | Forbidden (time restriction, suspended account) |
| 404  | Not found                          |
| 409  | Conflict (duplicate, or ambiguous login) |
| 429  | Rate limited                       |
| 500  | Internal server error              |
