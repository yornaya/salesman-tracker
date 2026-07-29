# Testing Guide

Complete guide to testing all three components of the B2B Salesman Tracking & Inventory Management System.

---

## 1. Backend Tests (No DB Required)

Every backend suite mocks `src/config/db`, so none of them need a running
PostgreSQL. Requiring `src/app.js` no longer binds a port either — `start()` is
guarded by `require.main === module`.

### Run the whole backend suite:

```bash
cd backend-server
npm test          # jest --coverage
```

```bash
npx jest --verbose   # all three suites, no coverage report
```

### What's tested:

| Test File | Tests |
|---|---|
| `tests/auth.test.js` | JWT generation and verification (including expiry vs. tampering), password hashing, employee-code format and alphabet |
| `tests/api.integration.test.js` | The full HTTP layer: routing, auth middleware, validation, error shapes, Socket.io emits, **stock reconciliation on cancel / edit / delete**, and the status-transition whitelist |
| `tests/authz.cross-tenant.test.js` | Merchant A cannot read or write merchant B's data — and, crucially, asserts the generated SQL actually carries the `merchant_id` predicate |

### Expected output:

```
 PASS  tests/auth.test.js
 PASS  tests/api.integration.test.js
 PASS  tests/authz.cross-tenant.test.js
```

### A note on coverage

`npm test` produces a coverage report, but read it with care: the DB layer is
mocked throughout, so high line coverage here does **not** mean the SQL is
correct against a real database. The cross-tenant suite compensates by asserting
on the generated SQL directly; everything else is best confirmed by running the
stack (section 2).

---

## 1b. Android App Tests

```bash
cd salesman-android-app
npm test
```

Covers the offline location queue: what gets queued (network failures only,
never a 401/403), that the queue drains fully in 200-entry batches, that a
failed batch leaves the remainder intact, and that the 500-entry cap evicts
oldest-first.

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

# ─── Employee Code Lookup ─────────────────────────────────────
# POST + password — the old unauthenticated GET leaked account existence
curl -X POST http://localhost:5000/api/auth/employee/code   -H "Content-Type: application/json"   -d '{"phoneNumber":"+919876543210","password":"the-account-password"}'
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
1. **Login** with phone + password
2. **Employee code lookup** — enter phone to retrieve code
3. **Browse inventory** — verify products from backend load
4. **Place an order** — select products, enter client name, submit
5. **View order history** — verify order appears with status
6. **Enable background tracking** — toggle tracking on map tab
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
