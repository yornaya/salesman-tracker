# Salesman Tracker — Security & Quality Audits

This file holds two audits. Both are kept as written: the first is a
point-in-time record whose findings were addressed in the sessions that
followed, and the second was run against the finished system.

- [Audit 1 — 2026-07-26](#audit-1--2026-07-26) — the initial review
- [Audit 2 — 2026-08-09](#audit-2--2026-08-09) — run against a live stack

---

# Audit 1 — 2026-07-26

> **Status:** historical. Everything in this section has been addressed. Kept
> for the reasoning, not as a description of the code today.

Audit date: 2026-07-26. Scope: `backend-server/`, `merchant-website/`, `salesman-android-app/`, Docker configs, `docs/`.
Every finding below cites the file and line so it can be verified directly.

Severity key: **P0** = broken / data-corrupting / blocks deploy · **P1** = security or correctness bug · **P2** = quality, redundancy, drift.

---

## Summary

| Area | P0 | P1 | P2 |
|---|---|---|---|
| Build & deploy | 3 | 1 | 4 |
| Database schema | 1 | 2 | 3 |
| Backend logic | 1 | 7 | 6 |
| Merchant website | 1 | 4 | 7 |
| Android app | 1 | 4 | 5 |
| Tests | 1 | — | 5 |
| Docs | — | — | 9 |

The single most important cluster: **inventory stock is deducted when an order is placed and never restored or re-deducted afterwards**, so stock drifts permanently out of sync as soon as anyone cancels, edits, or deletes an order.

---

## P0 — Blocking

### 1. Production frontend image cannot build
`merchant-website/Dockerfile:53`
```dockerfile
COPY --from=build /app/public ./public
```
There is no `merchant-website/public/` directory in the repo. `COPY` with a missing source fails the build, so `docker compose -f docker-compose.prod.yml up --build` dies at the frontend stage. The dev target works because it uses `COPY . .`.

**Fix:** create `merchant-website/public/.gitkeep`, or drop the line.

### 2. `order_items.product_id` is `NOT NULL` with `ON DELETE SET NULL`
`backend-server/migrations/001_initial_schema.sql:57`
```sql
product_id UUID NOT NULL REFERENCES inventory(product_id) ON DELETE SET NULL,
```
These two constraints are mutually exclusive: any `DELETE FROM inventory` that a row still references raises `null value in column "product_id" violates not-null constraint`. `Inventory.delete()` (`src/models/Inventory.js:120-170`) works around this with 40 lines of manual cascade — which is itself destructive (it silently **deletes historical orders** that referenced only that product, `Inventory.js:152-154`).

**Fix:** change the FK to `ON DELETE RESTRICT` and soft-delete products, or make the column nullable and keep the historical `unit_price` snapshot. Then delete the manual cascade block.

### 3. Stock is never reconciled after the order is placed
- `orderController.placeOrder` deducts stock (`src/controllers/orderController.js:41`).
- `orderController.updateStatus` (`:188`) sets `cancelled` with **no restock**.
- `orderController.updateOrder` (`:224-246`) deletes all `order_items` and inserts new ones with **no stock adjustment at all** — quantity can go from 1 to 1000 and inventory never moves.
- `orderController.deleteOrder` (`:259`) removes the order with **no restock**.

There is also no status-transition validation anywhere: `PATCH /orders/:id/status` accepts `delivered → pending` or `cancelled → shipped`.

**Fix:** wrap cancel/edit/delete in the same transaction as a compensating `deductStock(-n)`, and add a transition whitelist in `Order.updateStatus`.

### 4. Order edit is split across two uncoordinated transactions
`src/controllers/orderController.js:214-246` — `Order.updateOrder()` commits the client-detail change, then a *separate* `runInTransaction` deletes and recreates items. If the second block throws (e.g. a product from another merchant), the client details are already saved and **the old items are gone**. Line 236 throws `Product ${productId} not found` after `deleteByOrder` has run.

### 5. `merchant-website/__tests__/Login.test.js` cannot pass
Lines 83 and 114 assert:
```js
expect(Cookies.set).toHaveBeenCalledWith('merchant_token', 'test-jwt-token', { expires: 7 });
```
`pages/login.js:43-47` actually calls it with `{ expires: 7, secure: false, sameSite: 'strict' }`. `toHaveBeenCalledWith` is an exact deep match, so both assertions fail. The claim that "all 100 tests pass" does not hold against the current source.

### 6. The project is not under version control
There is no `.git/` directory, no root `.gitignore`, and no `.gitignore` in `merchant-website/` or `salesman-android-app/`. Consequences already visible in the tree: ~22,000 `node_modules` files, `backend-server/.env`, `merchant-website/.env.local`, and a root `.env` are all sitting untracked and unprotected. The moment `git init && git add .` runs, secrets and dependencies get committed.

### 7. Android production builds point at the emulator loopback
`salesman-android-app/src/services/api.js:7`
```js
const API_URL = process.env.EXPO_PUBLIC_API_URL || 'http://10.0.2.2:5000/api';
```
`eas.json` defines `preview` and `production` profiles with **no `env` block**, so `eas build --profile preview` produces an APK hardcoded to `10.0.2.2` — unreachable on a real device. Also, `salesman-android-app/.env.example:4` declares `API_URL=`, but Expo only inlines variables prefixed `EXPO_PUBLIC_`, so copying that file has no effect.

**Fix:** add to `eas.json`:
```json
"preview":    { "env": { "EXPO_PUBLIC_API_URL": "https://api.yourdomain.com/api" } },
"production": { "env": { "EXPO_PUBLIC_API_URL": "https://api.yourdomain.com/api" } }
```
and rename the key in `.env.example`.

---

## P1 — Security & correctness

### Backend

**8. Unauthenticated employee-code lookup leaks account existence.**
`authController.getEmployeeCode` (`:116-125`) comments "Returns a uniform response … to avoid enumeration", but it returns the real `employee_code` when the phone exists and `null` when it doesn't — that *is* the enumeration oracle. Rate limited to 20/15min in prod (`rateLimiter.js:48`), which slows but doesn't prevent it.

**9. Employee login reveals account status before password check.**
`authController.loginEmployee:86-88` returns `403 Account is not active` before `comparePassword` runs. An attacker learns which phone numbers are registered *and* suspended without a valid password.

**10. Cross-merchant phone-number probing.**
`employeeController.create:12-15` calls `Employee.findByPhone(phoneNumber)` with no merchant scope, so merchant A gets `409` for a phone belonging to merchant B's employee. Same in `employeeController.update:102` and `authController.updateEmployeeProfile:189`. This is forced by `employees.phone_number VARCHAR(20) UNIQUE` being globally unique (`001_initial_schema.sql:17`) — two merchants can never employ the same person.
**Fix:** `UNIQUE (merchant_id, phone_number)` and scope `findByPhone` for the create/update paths. (Login lookup must stay global — see #11.)

**11. Employee login has no merchant discriminator.** `Employee.findByPhone` is the login lookup, so if the unique constraint is relaxed in #10, login becomes ambiguous. Plan for an employee-code or merchant-code login field before changing the constraint.

**12. `Employee.updateStatus` is unscoped.**
`src/models/Employee.js:163-169` — `UPDATE employees SET status=$1 WHERE employee_id=$2` with no `merchant_id`. It's only safe because `employeeController.updateStatus:130-133` does an ownership check first. That's a defence-in-depth gap; every sibling method (`update`, `delete`) scopes at the SQL level.

**13. Password-change endpoints are not brute-force limited.**
`authRoutes.js:22,25` — `PATCH /auth/merchant/password` and `/auth/employee/password` verify `currentPassword` but only get the generic 200-req/15min `apiLimiter`. `authLimiter` (10/15min) is applied to login but not here.

**14. Stored XSS in the map popup.**
`merchant-website/components/MapView.js:107-118` interpolates `loc.name` and `loc.phone_number` into `Popup.setHTML()` with no escaping. Employee names are attacker-supplied via `PUT /auth/employee/profile` (the salesman controls their own name). A salesman can inject script into their merchant's dashboard.
**Fix:** build the popup with `document.createElement` + `textContent`, or escape.

**15. `login_start_time` is compared in server-local time.**
`timeRestrictionMiddleware.js:41-45` builds `currentTime` from `now.getHours()` — the *container's* timezone (UTC in Docker), not the merchant's. An 08:00 IST restriction actually gates at 08:00 UTC = 13:30 IST. There is no timezone column on `merchants`.

**16. Unvalidated `from`/`to` on location history.**
`locationController.getHistory:108,121-126` passes `req.query.from`/`to` straight into a `timestamp >= $n` comparison. `validators.getLocationHistory` only checks the `employeeId` param. A malformed date produces a Postgres error → 500 with a logged stack.

**17. `verifyToken` returning `null` for both malformed and expired tokens** (`jwtHelper.js:20-26`) means clients can't distinguish "log in again" from "token tampered". Combined with `JWT_EXPIRES_IN` defaulting to `1h` (`config/env.js:8`), salesmen are hard-logged-out mid-shift with no refresh mechanism. Note the compose files override it to `7d`, so dev and the code default disagree.

**18. Employee-code collision is unhandled.**
`generateEmployeeCode()` (`utils/generateEmployeeCode.js:8-11`) takes 4 random bytes, hexes them, then `.slice(0, 6)` — throwing away a byte and leaving 24 bits (16.7M values). `employee_code` is `UNIQUE NOT NULL`, and `employeeController.create` has no retry, so a collision surfaces as a generic `500 Internal server error`. Birthday collision probability crosses 1% at ~580 employees across the whole platform.

### Frontend

**19. Socket listener is never removed.**
`merchant-website/services/socket.js:73-80`
```js
socket.on('location:update', (data) => { callback(data); });   // anonymous wrapper
return () => { socket.off('location:update', callback); };      // different reference
```
`off` receives `callback`, not the wrapper that was registered, so nothing is removed. Every remount stacks another handler.
**Fix:** `const handler = (d) => callback(d); socket.on(..., handler); return () => socket.off(..., handler);`

**20. State update nested inside a state updater.**
`merchant-website/pages/dashboard.js:110-118` calls `setStats(...)` from inside the `setLocations` updater. `next.config.js:3` enables `reactStrictMode`, which invokes updaters twice in dev — `activeEmployees` double-increments. Move the `isNew` check outside the updater.

**21. Refresh button passes a click event as the page number.**
`merchant-website/pages/orders.js:209` — `onClick={fetchOrders}` hands the React `MouseEvent` to `fetchOrders(p, f, searchTerm)`, so `const pg = p || page` (`:52`) becomes the event object and gets serialized into `?page=[object Object]`. Wrap it: `onClick={() => fetchOrders(1)}`.

**22. 401 handler leaves stale merchant data.**
`merchant-website/services/api.js:27` removes `merchant_token` but not `merchant_data`. The next page load reads a stale merchant record from the cookie.

**23. Password minimum length disagrees three ways.** Backend requires 8 (`validators.js:200`); `Layout.js:45` checks `< 6`; the input has `minLength={8}` (`Layout.js:149`). Android is worse — `MapScreen.js:300` checks 6 and the placeholder literally says "min 6 chars" (`:528`), so users type a 6-character password and get a server 400.

### Android

**24. Auth failures in the background task are queued as if offline.**
`backgroundLocationTracker.js:120-141` — the `catch` treats *any* error from `locationAPI.report` as offline and queues the ping. A 401/403 (expired token, suspended account) queues forever. Worse, the axios interceptor (`services/api.js:32-40`) calls `global.logoutCallback`, which is `undefined` in the headless background context, so it silently falls through to `AsyncStorage.multiRemove` and wipes the token from a background thread with no UI feedback.
**Fix:** only queue on network errors (`!err.response`); on 401/403 stop tracking.

**25. The offline queue is only flushed on app start.**
`flushLocationQueue` is called in `App.js:28`, `MapScreen.initMap:246`, and `toggleTracking:282`. Nothing flushes on reconnect, and each flush sends at most 200 of a 500-cap queue (`:88`). A salesman offline for a day loses 300 pings and needs three app restarts to send the rest.

**26. No session restore — token is stored but never used to skip login.**
`AppNavigator.js:84` hardcodes `initialRouteName="Login"`. `App.js:25` loads the token and does nothing with it. Combined with `JWT_EXPIRES_IN=1h` (#17), salesmen re-authenticate constantly.

**27. Phone number is not URL-encoded in the path.**
`services/api.js:51` — `` api.get(`/auth/employee/code/${phoneNumber}`) `` with a `+91…` value. Use `encodeURIComponent`.

---

## P2 — Redundancy & dead code

### Dead code (safe to delete)

| What | Where | Evidence |
|---|---|---|
| `src/config/testDb.js` (62 lines) | backend | Zero imports anywhere; also has unused `Pool` import and an unused `mockData` export |
| `uuid` dependency | `backend-server/package.json:23` | No `require('uuid')` in `src/`; IDs come from `gen_random_uuid()` |
| `join-employee` socket room | `app.js:87-95` | Nothing ever joins it — the Android app has no socket client (`package.json` has no `socket.io-client`) |
| `force-logout` emit | `employeeController.js:138-145` | Emits into the room above; no listener exists. Suspension only takes effect on the next HTTP 403 |
| `components/InventoryTable.js` (65 lines) | merchant-website | Not imported by `pages/inventory.js` or anything else |
| `getCurrentPosition`, `watchPosition`, `isLocationEnabled` | `src/services/locationService.js` | Only `requestLocationPermissions` is used; `MapScreen.js:232` calls `Location.getCurrentPositionAsync` directly instead |
| `EmployeeCode` stack route | `AppNavigator.js:87` | Never navigated to |
| Empty tab listener | `AppNavigator.js:65-69` | `tabPress` handler containing only a comment |
| Unused `View` import | `AppNavigator.js:5` | |
| `initTables()` | `config/db.js:112-117` | Its own comment says "this is redundant but harmless" — it's a one-line alias for `runMigrations` |

### Duplication

**28. Two query helpers doing the same thing.** `db.js` exports both `query` and `queryWithClient`. `Employee`/`Merchant`/`LocationLog` use `query`; `Order`/`Inventory`/`OrderItem` use `queryWithClient`. The integration test has to mock both to the same function and explains why in a comment (`api.integration.test.js:42-44`). Collapse to `queryWithClient` alone.

**29. Two transaction helpers.** `orderController.runInTransaction` (`:9-22`) and an inline `pool.connect()` block in `Inventory.delete` (`:125-169`). `Inventory.delete` also does `require('../config/db')` *inside the function body* while the module already imports from it at line 1.

**30. Change-password + logout UI duplicated.** `MapScreen.js` (the Home tab) has a full change-password modal at `:504-564` and two logout buttons (`:373` icon, `:500` row) — while `ProfileScreen.js` is the natural home for both and has neither. Merchant side duplicates it again in `Layout.js:124-175`.

**31. Pagination boilerplate repeated 4×.** The `page/limit/search` + `Math.min(Math.max(...))` clamp block is copy-pasted in `employeeController.list:53-71`, `inventoryController.list:28-42`, `orderController.listForMerchant:69-100`, `locationController.getRecentPings:76-93`. Same for the `findByMerchantPaginated` bodies in `Employee.js:64`, `Inventory.js:33`, `Order.js:70`.

**32. Every list endpoint has a dual paginated / non-paginated path** kept "for backward compat with the Android app". The Android app only calls `GET /inventory` unpaginated (`api.js:60`), so three of the four fallbacks are unused — and they behave *differently*: `Order.findByMerchantPaginated:81` excludes cancelled orders from the default count, while `Order.findByMerchant:53` includes them. The dashboard's "Total Orders" (`dashboard.js:37`) filters cancelled client-side; the Orders page's "of N" comes from the server. The two numbers won't match.

**33. Duplicate Android permissions.** `app.json:27-34` lists `ACCESS_COARSE_LOCATION` and `ACCESS_FINE_LOCATION` twice — once bare, once fully qualified.

**34. Duplicate employee-code tests.** `tests/employeeCode.test.js` is a strict subset of the `Employee Code Generation` block in `tests/auth.test.js:74-98`.

### Test quality

**35. There is no integration coverage — everything is mocked.** All four backend suites mock `src/config/db`. The "cross-tenant" suite (`authz.cross-tenant.test.js`) proves nothing about scoping: it *tells* the mock to return `{rows: []}` and then asserts a 404. It never inspects the generated SQL for the `merchant_id` predicate. Its own header admits this (`:8-9`).

**36. `MapView.test.js` asserts almost nothing** — three of four tests just check that `.map-container` exists. No marker, popup, or `fitBounds` assertion.

**37. `jest --coverage` is misleading** given #35–#36; high line coverage here does not imply behaviour coverage.

**38. `jest.setup.js` API mock is stale.** `merchant-website/jest.setup.js:62-85` omits `locationAPI` entirely, plus `authAPI.changePassword`, `employeeAPI.update/remove/resetPassword`, and `orderAPI.updateOrder/deleteOrder`. `LocationLogOverlay` imports `locationAPI` → `undefined` → its fetch throws into a silent catch.

**39. Untested endpoints:** `PUT /orders/:id`, `DELETE /orders/:id`, `GET /orders/my-stats`, `GET /locations/recent`, `PATCH /auth/*/password`, `PUT /auth/employee/profile`, `POST /employees/:id/reset-password`.

**40. `app.js` calls `start()` at import time** (`:199`), so requiring the app in a test binds a real port. The tests work around it by assigning magic ports 39271/39272 and swallowing `EADDRINUSE` (`app.js:30-32`). Export the app and move `start()` behind `if (require.main === module)`.

**41. Android app has no test tooling at all** — no `test` script, no jest, no testing-library in `salesman-android-app/package.json`.

### Other backend issues

**42. `runMigrations` has no lock.** `config/db.js:47-107` — two backend replicas starting together will both try to apply the same migration. Add `SELECT pg_advisory_lock(...)`.

**43. Migration counter is wrong.** `db.js:106` — `files.length - appliedSet.size` goes negative if `_migrations` ever contains a filename no longer on disk.

**44. `updated_at` is never set on insert.** Migration 004 adds the column and backfills existing rows, but `Order.create` (`Order.js:10-14`) doesn't populate it, so new orders show `updated_at = NULL` until first edit. The UI guards on it (`orders.js:328`), so new orders just show no timestamp.

**45. `getStatusHistory` failure is swallowed.** `orderController.getById:155-160` catches with an empty block and the comment "Migration might not have run yet" — masking any real error on that table forever.

**46. `Employee.delete` returns a boolean while `Order.delete` returns a row object.** Inconsistent contracts across sibling models.

**47. Unbounded reads for counts.** `dashboard.js:29-32` fetches *all* orders and *all* inventory just to display two numbers. `orders.js:98` and `OrderScreen.js:45` fetch the entire product catalogue for a picker. Add a `/stats` endpoint or use `?limit=1` and read `total`.

**48. `mapbox-gl` CSS is never imported.** No `import 'mapbox-gl/dist/mapbox-gl.css'` in `MapView.js`, `_app.js`, or `globals.css` — navigation controls and popups render unstyled.

**49. Live pings duplicate historical pings.** `LocationLogOverlay.js:79-81` concatenates `livePingsList` with `historicalPings` on page 1. Once a live ping is persisted server-side and page 1 is refetched, it appears twice with different keys. The header count (`:284`) is inflated accordingly.

### Infra

**50. Dev and prod compose share container names and the volume.** Both `docker-compose.yml:5` and `docker-compose.prod.yml:28` use `container_name: salesman-tracker-db` and volume `pgdata`, and both resolve to the same Compose project name (the directory). Running prod after dev silently reuses the dev database.

**51. `backend-server/Dockerfile:40` uses `COPY . .` in the production stage,** pulling in `tests/` and `.env.example`. `.dockerignore` does exclude `.env`, so no secret leaks — but the production image ships test code.

**52. Frontend production config is build-time only.** `next.config.js:5-8` reads `NEXT_PUBLIC_*` at build, and `docker-compose.prod.yml:94-97` passes them as build args. Changing the API URL requires a full image rebuild. This is documented in a comment but is a real operational constraint.

---

## Documentation drift

`docs/setup-instructions.md`
- `:116` — "No `.env` file is needed — all environment variables are configured in the compose files." **False.** `docker-compose.yml:33` uses `${JWT_SECRET:?Set JWT_SECRET in your .env file}`, which aborts `docker compose up` without a root `.env`.
- `:218` — "Edit `src/services/api.js` — update `API_URL`". The variable is `EXPO_PUBLIC_API_URL` and should be set via `eas.json`, not by editing source.
- `:263` — "falls back to a 30-second polling interval". Actual intervals are 60s for stats and 120s for locations (`dashboard.js:147-149`).
- `:284` — log line "Database tables initialised successfully" doesn't exist; the real one is `📊 Database tables ready` (`app.js:163`).
- `:285` — suggests `require('./src/config/db').initTables()`, an alias the code itself marks redundant.
- `:57` — sample health response omits `database`, `environment`, `status` degradation (`app.js:125-131`).

`docs/er-diagram.md`
- `:3` — "6 tables". There are 7 domain tables plus `_migrations` (`order_status_log` from migration 003 is missing entirely).
- `:26` and `:147` — employee status listed as `active/inactive/suspended`. The `CHECK` only allows `active` and `suspended` (`001:20`).
- Missing columns added by later migrations: `orders.client_address`, `orders.updated_at`, `location_logs.recorded_at`.

`docs/api-documentation.md` — 12 live endpoints are undocumented:
`PATCH /auth/merchant/password`, `PATCH /auth/employee/password`, `PUT /auth/employee/profile`, `GET /employees/:id`, `PUT /employees/:id`, `DELETE /employees/:id`, `POST /employees/:id/reset-password`, `GET /inventory/:id`, `GET /orders/:id`, `GET /orders/my-stats`, `PUT /orders/:id`, `DELETE /orders/:id`.

`docs/testing-guide.md:15` — `npx jest --verbose` runs all four suites (including the two that bind ports), not just the two listed at `:22-23`.

**Project README claims vs. reality:** "82 backend tests" — there are 95 `test()` calls across 4 files. "18 frontend tests" — correct. "All 100 tests pass" — contradicted by finding #5. "Android app has production server hardcoded" — it reads `EXPO_PUBLIC_API_URL` (finding #7). "Bare workflow" — `salesman-android-app/android/` contains only two `.gitkeep` files; this is managed workflow with prebuild.

---

## Suggested order of work

1. **#2 + #3 + #4** — schema FK and stock reconciliation. This is the only cluster actively corrupting data.
2. **#1, #7** — unblock the production frontend build and the Android release build.
3. **#6** — `git init`, add `.gitignore` files, rotate anything in the existing `.env` files.
4. **#14, #8, #9, #10, #13** — the security set.
5. **#5, #35, #40** — make the test suite honest: fix the failing assertion, add one real Postgres-backed integration suite, stop binding ports on import.
6. **#19, #20, #21, #24, #26** — client-side correctness.
7. Dead-code sweep (table above) and doc corrections — mechanical, low risk, ~400 lines removed.

---

# Audit 2 — 2026-08-09

The July audit above is kept as a point-in-time record; its findings were
addressed over the sessions that followed. This second audit was run against
the working system rather than by reading it — probes were fired at a live
stack backed by real PostgreSQL, and every finding below was reproduced before
being fixed.

Everything here has since been fixed unless the entry says otherwise.

## What was actually broken

### 1. Order quantities were unbounded
`POST /api/orders` accepted a single line of `2147483647` units — one order
worth roughly ₹107 billion — and stored it. Past `INT` range the value
overflowed the column and surfaced as a **500** rather than a refusal.

**Fixed:** quantity capped at 100,000 per line.

### 2. Order size was unbounded
2,000 lines were accepted in 1.25 s. Every line is a round trip inside one open
write transaction, so any signed-in salesman could hold one open indefinitely.

**Fixed:** 200 lines per order, 100 components per bundle.

### 3. Search terms were LIKE patterns, not text
Searching the catalogue for `%` matched every row; `SLM_1234` silently matched
`SLM-1234`. The terms were bound parameters — this was never injection — but
the wildcard language leaked through as broken search.

**Fixed:** `utils/likeTerm.js` escapes `%`, `_` and backslash at all seven call
sites.

### 4. The production `JWT_SECRET` check was dead code
`JWT_SECRET` carries a development fallback, so `env.JWT_SECRET` was never
falsy and `if (!env[key])` could not fire. Booting with `NODE_ENV=production`
and no secret started cleanly, signing every token with a value published in
this repository.

**Fixed:** checked against `process.env`, rejecting the shipped example values
and anything under 32 characters.

### 5. Rate limiting keyed on IP alone
With the app pinging every 30 seconds, a shop where several salesmen share one
Wi-Fi — or any carrier NAT — pooled all of it into a single 200-request bucket,
and one salesman locked out the rest.

**Fixed:** buckets by verified account identity, ceiling raised to 600. A
forged token falls back to the address, so it cannot buy a larger budget.

### 6. Body-parser failures returned 500
Oversized and malformed bodies were reported as internal errors, burying real
crashes under self-inflicted log noise.

**Fixed:** `413` and `400`. The JSON limit dropped from 10 MB to 256 KB.

### 7. The merchant site sent no security headers
**Fixed:** CSP, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`,
`Permissions-Policy`, HSTS, and the version banner removed.

### 8. The merchant token was readable by page JavaScript
Set with `js-cookie`, so any XSS on the dashboard was a complete account
takeover for seven days, usable from anywhere.

**Fixed:** the token moved to an HttpOnly, `SameSite=Strict` cookie set by the
site's own server, with a same-origin proxy attaching the header. Sockets get a
separate 60-second scoped token, since a handshake needs its credential in
JavaScript.

### 9. Suspension did not end sessions
Suspending a salesman blocked their next request, but reactivating them later
silently revived every token issued before the suspension — including one on a
phone that prompted it.

**Fixed:** suspending bumps `token_version`; reactivating does not.

### 10. Merchants had no password recovery
A salesman who forgets their password gets a reset from their merchant. A
merchant who forgets theirs was locked out permanently, with no tier above
them.

**Fixed:** `scripts/reset-merchant-password.js`. Deliberately a script rather
than an emailed link — a link flow means a mail provider, a token table and an
unauthenticated endpoint that hands out account access if any part is wrong.

### 11. Weak password floor, no per-account lockout
Eight characters, no breach check, and only an IP-keyed limiter — so attempts
spread across addresses could grind one known account.

**Fixed:** 12 characters, Have I Been Pwned via k-anonymity, and a per-account
backoff that expires on its own rather than a hard lock.

### 12. Image URLs were permanent capabilities
Protected only by an unguessable filename, so a leaked link worked forever with
no way to withdraw it.

**Fixed:** HMAC-signed URLs bound to their path, expiring after 24 hours.

### 13. The app's token sat in AsyncStorage
Plaintext SQLite in the app's data directory.

**Fixed:** `expo-secure-store`, backed by the Android Keystore, with migration
so upgrading does not sign everyone out.

### 14. No audit trail
`order_status_log` and `geofence_events` covered orders and movement; deleting
a product, archiving a client or resetting a password left no trace.

**Fixed:** `audit_log`, written in the same transaction as the action.

### 15. Release builds could ship cleartext
`EXPO_PUBLIC_API_URL` defaults to plain HTTP for the emulator. A release built
without it would fall back silently and send bearer tokens in the clear.

**Fixed:** the app refuses to start, and Android's `usesCleartextTraffic` is
off for https builds.

### 16. Local-only file storage
One backend replica was fine; two would each hold a different subset of photos.

**Fixed:** a driver interface with `local` and `s3` implementations, verified
against a real MinIO server.

### 17. Secret scanning could not fail the build
gitleaks ran with `continue-on-error`, and both Trivy steps carried
`exit-code: 0`. The one control that would catch a committed credential was
decorative.

**Fixed:** gitleaks blocks, with full history fetched. Trivy and `npm audit`
stay advisory on purpose — a HIGH there is usually unreachable upstream, and
blocking on it trains people to ignore a red build.

### 18. `Employee.findById` was unscoped in the delete path
Found while wiring the audit trail. The 404 was correct, but by luck of
ordering rather than by scoping.

**Fixed:** the controller checks the row it gets back, and the cross-tenant
test now asserts the `DELETE` was never issued.

### 19. The on-duty timer pinned itself to 24:00:00
Reported from the field. A session left running overnight reset the day's
counter but not its anchor, so elapsed time was measured from whenever the
shift began. Past a day it overflowed and the 24-hour cap was what got
displayed; pressing Stop wrote the capped figure into the weekly log.

**Fixed:** `utils/trackingTime.js` splits a session at midnight and credits the
earlier part to the day it happened on. A one-time pass discards totals already
stored at the cap, since fixing the arithmetic did nothing about values already
written.

## Verified clean

Tenant isolation (14 cross-tenant probes), stock races (8 concurrent orders for
1 unit → exactly one 201), no user-derived SQL interpolation, upload handling
(magic-byte checks, server-generated names, traversal guard), Socket.io
handshake auth and room ownership, CSPRNG for codes and passwords, no secrets
in git history, no `dangerouslySetInnerHTML`.

## Still open

| Issue | Why it is still open |
|---|---|
| **10 advisories in the Android app** | All from `image-size`, pulled in by Metro. Its newest published version is still inside the vulnerable range, and Metro 0.87.0 — newer than Expo SDK 57 ships — still declares it, so an SDK upgrade would not clear them either. Build tooling; never in the APK. |
| **7 `set-state-in-effect` lint warnings** | Every list page fetching its first page on mount. The state updates already happen after an `await`; clearing the rule means adopting a data-fetching library, which is a larger decision than a lint fix. Documented in `eslint.config.mjs`. |
| **Repository is public** | A deliberate choice. No secrets are in the history and gitleaks now blocks the build, but it removes the margin for a mistake. |

The two React Compiler rules that caught real hazards — ref writes during
render, and effects closing over a `const` in its temporal dead zone — were
fixed and are set to **error**, so they cannot come back.

## Notes on method

Two things in this audit are worth carrying forward.

**Mocked tests cannot see SQL errors.** A `CASE` expression reusing one bind
parameter two ways passed all 374 backend tests and failed instantly against
Postgres. Anything touching real queries needs a live probe.

**Confirm a fix cures the reported symptom, not a nearby one.** The timer fix
looked complete and did not help, because the bad value was already stored on
the device. Reproducing the exact reported state first is what caught it.
