# Testing Guide

Complete guide to testing all three components of the B2B Salesman Tracking &
Inventory Management System.

**674 automated tests:** 374 backend, 154 merchant website, 146 Android app.

---

## 1. Backend Tests (No DB Required)

Every backend suite mocks `src/config/db`, so none of them need a running
PostgreSQL. Requiring `src/app.js` does not bind a port — `start()` is guarded
by `require.main === module`.

`jest.setup.js` also blocks outbound network. Registration and password changes
check new passwords against Have I Been Pwned; without the block every run
would make real requests to a third party, which is slow, dependent on someone
else's uptime, and tells them the suite ran.

### Run the whole backend suite

```bash
cd backend-server
npm test              # jest --coverage — 378 tests
npx jest --verbose    # no coverage report
```

### What's tested

| Test File | Tests |
|---|---|
| `tests/auth.test.js` | JWT generation and verification (expiry vs. tampering), password hashing, employee-code format and alphabet |
| `tests/api.integration.test.js` | The full HTTP layer: routing, auth middleware, validation, error shapes, Socket.io emits, **stock reconciliation on cancel / edit / delete**, and the status-transition whitelist |
| `tests/authz.cross-tenant.test.js` | Merchant A cannot read or write merchant B's data — and asserts the generated SQL actually carries the `merchant_id` predicate |
| `tests/envConfig.test.js` | Production refuses to start with a missing, short, or example `JWT_SECRET` |
| `tests/passwordPolicy.test.js` | The breach lookup (only five hash characters leave the process; fails open) and the per-account login backoff |
| `tests/socketScope.test.js` | A socket token is refused on HTTP routes, and an access token is refused by the handshake |
| `tests/signedUpload.test.js` | Image URLs are bound to their path and expire; forged and tampered signatures are rejected |
| `tests/storage.test.js` | Driver selection, and the local driver refusing to read or delete outside the upload root |
| `tests/inputLimits.test.js` | Order size, line quantity, bundle size, literal search terms, 413 and 400 on bad bodies |
| `tests/rateLimitKey.test.js` | The general limiter buckets by verified identity; a forged token falls back to address |
| `tests/listSorting.test.js`, `tests/sorting.test.js` | Whitelisted `ORDER BY` construction and category grouping |
| `tests/orderRemarks.test.js` | Optional remarks, stored as NULL when blank |
| `tests/pingLog.test.js` | Location reporting and the tracking-state flag |
| `tests/phoneNumber.test.js`, `tests/countryListParity.test.js` | E.164 composition, and the three country lists staying identical |

### A note on coverage

`npm test` produces a coverage report, but read it with care: the DB layer is
mocked throughout, so high line coverage does **not** mean the SQL is correct
against a real database.

This is not hypothetical. A `CASE` expression that reused one bind parameter
two ways passed the entire mocked suite and failed instantly against Postgres
with *"inconsistent types deduced for parameter $1"* — a mock does not
type-check SQL. The cross-tenant suite compensates by asserting on generated
SQL directly; everything else is best confirmed by running the stack
(section 2).

---

## 1b. Merchant Website Tests

```bash
cd merchant-website
npm test        # 156 tests
npm run lint    # eslint . — `next lint` was removed in Next 16
```

| Test File | Tests |
|---|---|
| `Login.test.js` | Sign-in and registration go through the site's own route, and the page never writes a token cookie itself |
| `Layout.test.js` | Logout goes through the server — page JavaScript cannot delete an HttpOnly cookie — and still leaves the dashboard if that call fails |
| `CatalogueSections.test.js` | Products, services and bundles stay grouped under their category under every sort |
| `TableSorting.test.js` | Sorting is requested from the server, not applied to one page of rows |
| `MapView` / `MapMarkers` / `MapHighlight` | Marker rendering, popups built with `textContent`, and highlight-on-click |
| `GeofenceBanner.test.js` | The standing out-of-area banner |
| `LocationLogOverlay.test.js` | Per-salesman ping log, deduplicated against live events |
| `PhoneInput.test.js` | Dial code from the merchant's country |
| `LocationPickerSearch.test.js` | The map search box does not submit the surrounding form |
| `apiMock.test.js` | The shared API mock covers every exported method — a missing one is `undefined` at call time and hides failures |

---

## 1c. Android App Tests

```bash
cd salesman-android-app
npm test        # 146 tests
```

| Test File | Tests |
|---|---|
| `trackingTime.test.js` | On-duty time across day boundaries: a session crossing midnight is split, the evening credited to the day it happened on, and totals left by the old capped timer are discarded once |
| `authStorage.test.js` | The token lives in SecureStore, migrates out of AsyncStorage on first read, is cleared from both on logout, and reaches the request interceptor |
| `releaseTransport.test.js` | A release build refuses a non-HTTPS API URL, and `app.config.js` blocks Android cleartext for https builds while leaving development alone |
| `backgroundLocationTracker.test.js` | The offline queue: network failures only (never a 401/403), draining in 200-entry batches, partial-failure recovery, and the 500-entry cap evicting oldest-first |
| `GeofenceWarnings.test.js` | The pinned notification and centre-screen warning when outside the working area |
| `LogoutLoop.test.js` | A failed logout cannot loop into a request storm |
| `InventoryCatalogue.test.js`, `OrderScreenCatalogue.test.js` | Products, services and bundles grouped by category |
| `OrderScreenClientDetails.test.js`, `OrderScreenRemarks.test.js` | Client picker and optional remarks |
| `ScreensRender.test.js` | Every screen mounts and runs its focus effect |
| `countries.test.js` | Country list parity with the other two projects |

`jest.setup.js` installs a working in-memory SecureStore. The mock shipped with
jest-expo accepts writes and returns `undefined` on read, so without this the
suite would pass while exercising only the AsyncStorage fallback.

---

## 2. Backend API Testing (Requires PostgreSQL)

### Step 1: Start PostgreSQL

**Option A — Local PostgreSQL:**
```bash
# Check if PostgreSQL is running
pg_isready

# If not, start it (varies by OS)
# macOS: brew services start postgresql
# Linux: sudo systemctl start postgresql
# Windows: net start postgresql-x64-16
```

**Option B — Docker (easiest):**
```bash
docker run -d \
  --name salesman-db \
  -e POSTGRES_USER=postgres \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=salesman_tracker \
  -p 5432:5432 \
  postgres:16
```

### Step 2: Configure and start the backend

```bash
cd backend-server

# Create .env file
cat > .env << EOF
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/salesman_tracker
JWT_SECRET=test-secret-key-for-development
PORT=5000
NODE_ENV=development
EOF

# Start the server
npm run dev
```

### Step 3: Test with curl commands

```bash
# ─── Health Check ────────────────────────────────────────────
curl http://localhost:5000/api/health
# {"status":"ok","timestamp":"...","uptime":...}

# ─── Register a Merchant ─────────────────────────────────────
curl -X POST http://localhost:5000/api/auth/merchant/register \
  -H "Content-Type: application/json" \
  -d '{
    "businessName": "Test Store",
    "email": "test@store.com",
    "password": "testpass123",
    "loginStartTime": "06:00"
  }'

# Save the token from the response
# Example: TOKEN="eyJhbGci..."

# ─── Merchant Login ──────────────────────────────────────────
curl -X POST http://localhost:5000/api/auth/merchant/login \
  -H "Content-Type: application/json" \
  -d '{
    "email": "test@store.com",
    "password": "testpass123"
  }'

# ─── Create an Employee ──────────────────────────────────────
curl -X POST http://localhost:5000/api/employees \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "name": "Rahul Sharma",
    "phoneNumber": "+919876543210",
    "assignedRegion": "North District"
  }'

# Save the employee credentials from the response

# ─── List Employees ───────────────────────────────────────────
curl http://localhost:5000/api/employees \
  -H "Authorization: Bearer $TOKEN"

# ─── Employee Login (test time restriction) ──────────────────
# Note: Login will fail if current time is before 06:00
curl -X POST http://localhost:5000/api/auth/employee/login \
  -H "Content-Type: application/json" \
  -d '{
    "phoneNumber": "+919876543210",
    "password": "<password-from-create-response>"
  }'

# Save the employee token as EMP_TOKEN

# ─── Add Inventory Items ─────────────────────────────────────
curl -X POST http://localhost:5000/api/inventory \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "productName": "Coca-Cola 250ml",
    "category": "Beverages",
    "quantityAvailable": 100,
    "price": 20.00
  }'

curl -X POST http://localhost:5000/api/inventory \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "productName": "Pepsi 250ml",
    "category": "Beverages",
    "quantityAvailable": 80,
    "price": 18.00
  }'

# ─── List Inventory (as merchant) ─────────────────────────────
curl http://localhost:5000/api/inventory \
  -H "Authorization: Bearer $TOKEN"

# ─── List Inventory (as employee) ─────────────────────────────
curl http://localhost:5000/api/inventory \
  -H "Authorization: Bearer $EMP_TOKEN"

# ─── Report Location (as employee) ────────────────────────────
curl -X POST http://localhost:5000/api/locations \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $EMP_TOKEN" \
  -d '{
    "latitude": 28.6123456,
    "longitude": 77.2345678
  }'

# Report a few more locations
curl -X POST http://localhost:5000/api/locations \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $EMP_TOKEN" \
  -d '{"latitude": 28.6200000, "longitude": 77.2400000}'

curl -X POST http://localhost:5000/api/locations \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $EMP_TOKEN" \
  -d '{"latitude": 28.6300000, "longitude": 77.2500000}'

# ─── Get Latest Locations (as merchant — for map) ─────────────
curl http://localhost:5000/api/employees/locations \
  -H "Authorization: Bearer $TOKEN"

# ─── Place an Order (as employee — tests atomic transaction) ──
# First get the product IDs
PRODUCTS=$(curl -s http://localhost:5000/api/inventory \
  -H "Authorization: Bearer $EMP_TOKEN")
echo $PRODUCTS | jq '.products[0].product_id'
echo $PRODUCTS | jq '.products[1].product_id'

# Replace PRODUCT_ID_1 and PRODUCT_ID_2 below
curl -X POST http://localhost:5000/api/orders \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $EMP_TOKEN" \
  -d '{
    "clientName": "Ramesh General Store",
    "clientContact": "+919811223344",
    "items": [
      {"productId": "PRODUCT_ID_1", "quantity": 5},
      {"productId": "PRODUCT_ID_2", "quantity": 3}
    ]
  }'

# ─── List Orders (as merchant) ────────────────────────────────
curl http://localhost:5000/api/orders \
  -H "Authorization: Bearer $TOKEN"

# ─── Update Order Status (as merchant) ────────────────────────
# Replace ORDER_ID below
curl -X PATCH http://localhost:5000/api/orders/ORDER_ID/status \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{"status": "confirmed"}'

# ─── Test Insufficient Stock (should fail) ────────────────────
# Try ordering more than available
curl -X POST http://localhost:5000/api/orders \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $EMP_TOKEN" \
  -d '{
    "clientName": "Test Client",
    "items": [
      {"productId": "PRODUCT_ID_1", "quantity": 9999}
    ]
  }'
# Expected: 400 error with "Insufficient stock" message

# ─── Test Time Restriction ────────────────────────────────────
# Set loginStartTime to a future time and try logging in
# Expected: 403 error with time restriction message

# ─── Phone numbers are unique platform-wide ───────────────────
# Create a salesman under one merchant, then try the same number under
# another. Expected: 409 both times, and the message never says which
# merchant already holds it.
curl -X POST http://localhost:5000/api/auth/employee/login   -H "Content-Type: application/json"   -d '{"phoneNumber":"+919876543210","password":"the-account-password"}'
# Expected: 200 — the number resolves the account on its own, so no
# employee code is needed.
```

---

## 3. Test the Atomic Transaction

The most important business logic to test is the atomic order placement:

1. Check inventory stock before order:
   ```bash
   curl http://localhost:5000/api/inventory -H "Authorization: Bearer $TOKEN"
   ```

2. Place an order (deducts stock + creates order + creates order_items atomically):
   ```bash
   curl -X POST http://localhost:5000/api/orders \
     -H "Content-Type: application/json" \
     -H "Authorization: Bearer $EMP_TOKEN" \
     -d '{ "clientName": "Test", "items": [{"productId": "PID", "quantity": 5}] }'
   ```

3. Verify stock was deducted and order was created:
   ```bash
   curl http://localhost:5000/api/inventory -H "Authorization: Bearer $TOKEN"
   ```

4. **Edge case test**: Try ordering more than available stock — should fail with 400 and NOT partially deduct stock.

### 3b. Stock reconciliation (the cluster that used to corrupt data)

Stock was previously deducted at order time and never touched again, so it drifted
permanently out of sync as soon as anyone cancelled, edited, or deleted an order.
Verify each compensating path against a real database:

| # | Do this | Expected stock change |
|---|---------|-----------------------|
| 1 | Place an order for 10 units | −10 |
| 2 | `PATCH /orders/:id/status` → `cancelled` | **+10** (back to the starting level) |
| 3 | Place another order for 10, then `PUT /orders/:id` with `quantity: 3` | net −3, not −13 |
| 4 | `PUT /orders/:id` with a quantity larger than stock | **no change at all** — 400, and the original items survive |
| 5 | `PATCH /orders/:id/status` → `delivered`, then `DELETE /orders/:id` | no change (delivered stock was legitimately consumed) |
| 6 | Cancel an order, then `DELETE` it | no change (cancelling already restocked; it must not restock twice) |

Also check the transition whitelist — each of these must return 400 and leave the
order untouched:

```bash
# delivered -> pending, cancelled -> shipped, delivered -> cancelled
curl -X PATCH http://localhost:5000/api/orders/$ORDER_ID/status   -H "Content-Type: application/json"   -H "Authorization: Bearer $TOKEN"   -d '{"status":"pending"}'
```

### 3c. Product deletion preserves order history

```bash
# Place an order containing a product, then delete that product
curl -X DELETE http://localhost:5000/api/inventory/$PID -H "Authorization: Bearer $TOKEN"

# The order must still exist, with its line items intact
curl http://localhost:5000/api/orders/$ORDER_ID -H "Authorization: Bearer $TOKEN"
```

The line keeps its `unit_price` and `product_name` snapshots; only `product_id`
goes NULL. Deleting a product must **never** delete an order.

---

## 4. Merchant Website Testing (Next.js)

### Start the frontend:

```bash
cd merchant-website

# Create .env.local
cat > .env.local << EOF
NEXT_PUBLIC_API_URL=http://localhost:5000/api
NEXT_PUBLIC_MAPBOX_TOKEN=your-mapbox-token-here
EOF

npm run dev
```

### Test the web app:

1. **Open** `http://localhost:3000`
2. **Register** a merchant account
3. **Create employees** at `/employees` — verify codes & passwords are generated
4. **Add inventory** at `/inventory` — add, edit, delete products
5. **View dashboard** at `/dashboard` — verify stats load
6. **Check map** — verify locations appear (after employee reports location)
7. **Test authentication** — logout and login again

---

## 5. Android App Testing (Expo)

### Prerequisites:
- Expo Go app on your phone, or Android emulator
- Backend server running on your machine

### Start the app:

```bash
cd salesman-android-app
npm install
npx expo start
```

### On a physical device:
1. Update `API_URL` in `src/services/api.js` to your machine's local IP:
   ```js
   const DEFAULT_API_URL = 'http://192.168.x.x:5000/api';
   ```
2. Scan the QR code with Expo Go
3. Log in with employee credentials from step 2

### Test flow:
1. **Login** with phone + password — there is no third field to fill in
2. **Browse inventory** — verify products from backend load
3. **Place an order** — select products, enter client name, submit
4. **View order history** — verify order appears with status
5. **Enable background tracking** — toggle tracking on map tab
6. **Check the profile** — the employee code is shown there, as an identifier
7. **Verify location reporting** — check backend logs or merchant dashboard

---

## 6. Running Tests Programmatically

### Run all backend unit tests:

```bash
cd backend-server
npx jest --coverage
```

### Watch mode (tests re-run on file changes):

```bash
cd backend-server
npx jest --watch
```

### Run a single test file:

```bash
npx jest tests/auth.test.js
```

### Run everything, all three projects:

```bash
(cd backend-server     && npx jest --coverage=false)   && (cd merchant-website     && npx jest --coverage=false)   && (cd salesman-android-app && npx jest --coverage=false)
```

### Confirming a test would actually fail

A test that passes against the bug it was written for is worse than no test.
This suite has had one: an early render check asserted the tree was non-empty,
which the loading spinner satisfied, so it passed against the very fault it
was meant to catch.

The habit that catches this is to break the code on purpose and confirm the
test goes red:

```bash
# Example: does the release-transport guard really block a plain-HTTP URL?
cd salesman-android-app
# temporarily weaken the check in src/services/api.js, then:
npx jest __tests__/releaseTransport.test.js   # must FAIL
# restore, then:
npx jest __tests__/releaseTransport.test.js   # must PASS
```

---

## 7. Common Issues & Debugging

| Symptom | Solution |
|---------|----------|
| `ECONNREFUSED` on DB | PostgreSQL not running — start it or use Docker |
| `401 Unauthorized` on API | Token expired or missing `Bearer ` prefix |
| `403 Time Restriction` | Current time is before `login_start_time` — change it in merchant settings |
| Map not loading on website | Mapbox token missing or invalid — get one at mapbox.com |
| Location not updating on Android | Background location permission not granted — enable in Settings |
| CORS errors | Backend CORS is permissive in dev — check `app.js` |
| Tests timeout | Increase Jest timeout in `package.json` |
