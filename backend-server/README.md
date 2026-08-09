# Salesman Tracker — Backend Server

Node.js + Express REST API for the B2B Salesman Tracking & Inventory
Management System.

## Tech Stack

- **Runtime:** Node.js >= 20
- **Framework:** Express 4
- **Database:** PostgreSQL 16
- **Auth:** JWT + bcrypt, with a per-account token version for revocation
- **Real-time:** Socket.io
- **File storage:** local disk or any S3-compatible bucket

## Getting Started

### Prerequisites

- Node.js >= 20
- PostgreSQL >= 14
- npm

### Installation

```bash
cd backend-server
npm install
cp .env.example .env
```

### Configuration

Required:

- `DATABASE_URL` — PostgreSQL connection string
- `JWT_SECRET` — signing key

In production the server validates these at startup and **refuses to boot** if
`JWT_SECRET` is missing, shorter than 32 characters, or one of the example
values shipped in this repository. Generate a real one with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Optional:

| Variable | Default | Notes |
|---|---|---|
| `JWT_EXPIRES_IN` | `7d` | Tokens are revocable regardless — see below |
| `PORT` | `5000` | |
| `CORS_ORIGIN` | — | Comma-separated. Production denies all origins if unset |
| `UPLOAD_DIR` | `./uploads` | Local storage driver only |
| `STORAGE_DRIVER` | `local` | `local` or `s3` |
| `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | — | Required when `STORAGE_DRIVER=s3` |
| `S3_REGION`, `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE` | — | Endpoint and path style are needed for R2, B2 and MinIO |

### Database

Migrations in `migrations/` are applied on startup, once each, tracked in a
`_migrations` table and guarded by a Postgres advisory lock so two replicas
starting together cannot both apply the same file.

### Run

```bash
npm run dev     # auto-reload
npm start       # production
npm test        # 378 tests
```

## Operator scripts

### Resetting a merchant's password

There is no self-service recovery for merchants and no tier above them — a
salesman who forgets their password gets a reset from their merchant, but a
merchant who forgets theirs is locked out. This is the way back in:

```bash
# Under Docker — run it where the server runs, so it reaches the server's database
docker compose exec backend node scripts/reset-merchant-password.js --list
docker compose exec backend node scripts/reset-merchant-password.js --email owner@shop.com

# Or directly
npm run reset-password -- --list
```

It generates a passphrase (or accepts `--password`, held to the same length and
breach rules as the signup form), ends every existing session for that account,
clears any login throttle, and records itself in the audit trail. The password
is printed once and stored only as a hash.

The script checks the schema before doing anything and names the database,
address, port and version it actually reached — a developer machine with its
own PostgreSQL on 5432 will otherwise silently answer instead of the container.

## Security model

**Token revocation.** Every account carries a `token_version` embedded in its
JWTs and compared on each request. Changing a password or suspending a salesman
bumps it, which invalidates every token issued before that moment. The
comparison is free: `authMiddleware` already loads the account row to check it
exists and is active.

**Socket tokens.** The dashboard's real token lives in an HttpOnly cookie that
page scripts cannot read. A Socket.io handshake needs a credential in
JavaScript, so `POST /api/auth/socket-token` issues one scoped to opening a
socket, valid for 60 seconds. Every HTTP route refuses it, and the handshake
refuses anything without the scope.

**Password policy.** 12-character minimum, and new passwords are checked
against Have I Been Pwned using their k-anonymity range API — only the first
five characters of the SHA-1 hash leave the process. The check fails open, so
an outage at their end cannot stop someone changing a password.

**Generated credentials.** A new salesman's password is 14 characters drawn
with `crypto.randomInt` from a 58-symbol alphabet — 82 bits, or a keyspace of
4.9 × 10²⁴. With a thousand salesmen the chance that *any* two share a password
is around 1 in 10¹⁹.

That is left as a probabilistic guarantee rather than an enforced uniqueness
check, deliberately. bcrypt salts every hash, so checking would mean comparing
each new password against every stored row — unbounded work on every create, to
prevent something that will not happen. `tests/auth.test.js` pins the entropy,
the alphabet and the use of a cryptographic source instead, so the argument
cannot be weakened by accident.

Employee codes are generated the same way but are only 6 symbols, so collisions
*are* possible; the insert retries with a fresh code up to five times rather
than surfacing a 500.

**Login throttling.** Five free attempts per account, then a delay doubling
from 30 seconds to a 15-minute ceiling, expiring on its own. Deliberately not a
hard lock: this system has no support desk, so "locked until an administrator
intervenes" would let anyone who knows a merchant's email shut them out.

**Rate limiting.** The general limiter buckets a signed-in caller by verified
identity rather than address, so salesmen sharing one office Wi-Fi or a carrier
NAT do not exhaust each other's budget. Login stays address-keyed, where
credential guessing belongs.

**Uploads.** Storefront photos are validated by magic bytes, stored under
server-generated random names, and served through this API behind an HMAC
signature that expires after 24 hours. The bucket must stay private under the
`s3` driver, or URLs become permanent again.

## API Endpoints

| Method | Endpoint                              | Auth       | Description                        |
|--------|---------------------------------------|------------|------------------------------------|
| POST   | `/api/auth/merchant/register`         | —          | Register a new merchant            |
| POST   | `/api/auth/merchant/login`            | —          | Merchant login                     |
| PATCH  | `/api/auth/merchant/password`         | Merchant   | Change own password; returns a replacement token |
| POST   | `/api/auth/employee/login`            | —          | Salesman login                     |
| PATCH  | `/api/auth/employee/password`         | Employee   | Change own password                |
| PUT    | `/api/auth/employee/profile`          | Employee   | Update own name/phone              |
| POST   | `/api/auth/socket-token`              | Both       | 60-second token for the Socket.io handshake |
| GET    | `/api/auth/countries`                 | —          | Supported countries and dial codes |
| POST   | `/api/employees`                      | Merchant   | Create a salesman (optionally with a geofence) |
| GET    | `/api/employees`                      | Merchant   | List salesmen                      |
| GET    | `/api/employees/locations`            | Merchant   | Latest position of everyone tracking |
| GET    | `/api/employees/:id`                  | Merchant   | One salesman                       |
| PUT    | `/api/employees/:id`                  | Merchant   | Update name / phone / region / geofence |
| PATCH  | `/api/employees/:id/status`           | Merchant   | Suspend or reactivate; suspending ends their sessions |
| DELETE | `/api/employees/:id`                  | Merchant   | Delete a salesman                  |
| POST   | `/api/employees/:id/reset-password`   | Merchant   | Issue a new password and sign the salesman out everywhere |
| GET    | `/api/inventory`                      | Both       | List products                      |
| GET    | `/api/inventory/:id`                  | Both       | One product                        |
| POST   | `/api/inventory`                      | Merchant   | Add a product                      |
| PUT    | `/api/inventory/:id`                  | Merchant   | Update a product                   |
| DELETE | `/api/inventory/:id`                  | Merchant   | Delete a product                   |
| GET    | `/api/services`                       | Both       | List services                      |
| GET    | `/api/services/:id`                   | Both       | One service                        |
| POST   | `/api/services`                       | Merchant   | Add a service                      |
| PUT    | `/api/services/:id`                   | Merchant   | Update a service                   |
| PATCH  | `/api/services/:id/status`            | Merchant   | Archive or restore                 |
| DELETE | `/api/services/:id`                   | Merchant   | Delete a service                   |
| GET    | `/api/bundles`                        | Both       | List bundles                       |
| GET    | `/api/bundles/:id`                    | Both       | One bundle with components         |
| POST   | `/api/bundles`                        | Merchant   | Create a bundle                    |
| PUT    | `/api/bundles/:id`                    | Merchant   | Update a bundle                    |
| PATCH  | `/api/bundles/:id/status`             | Merchant   | Archive or restore                 |
| DELETE | `/api/bundles/:id`                    | Merchant   | Delete a bundle                    |
| GET    | `/api/catalog`                        | Both       | Everything sellable, in one read   |
| GET    | `/api/clients`                        | Both       | List clients                       |
| GET    | `/api/clients/:id`                    | Both       | One client                         |
| POST   | `/api/clients`                        | Merchant   | Create a client (multipart, optional photo) |
| PUT    | `/api/clients/:id`                    | Merchant   | Update a client                    |
| PATCH  | `/api/clients/:id/status`             | Merchant   | Archive or restore                 |
| DELETE | `/api/clients/:id`                    | Merchant   | Delete a client with no orders     |
| POST   | `/api/orders`                         | Employee   | Place an order (max 200 lines)     |
| GET    | `/api/orders/my-orders`               | Employee   | Own orders                         |
| GET    | `/api/orders/my-stats`                | Employee   | Own order counts and values        |
| GET    | `/api/orders`                         | Merchant   | All orders                         |
| GET    | `/api/orders/stats`                   | Merchant   | Order counts for the dashboard     |
| GET    | `/api/orders/:id`                     | Both       | Order detail + status timeline     |
| PATCH  | `/api/orders/:id/status`              | Merchant   | Update status; cancelling restores stock |
| PUT    | `/api/orders/:id`                     | Merchant   | Edit a pending/confirmed order     |
| DELETE | `/api/orders/:id`                     | Merchant   | Delete a delivered/cancelled order |
| POST   | `/api/locations`                      | Employee   | Report a position                  |
| POST   | `/api/locations/batch`                | Employee   | Batch report (max 200)             |
| PATCH  | `/api/locations/tracking`             | Employee   | Start/stop tracking                |
| GET    | `/api/locations/recent`               | Merchant   | Recent pings across the team       |
| GET    | `/api/locations/summary`              | Merchant   | Per-salesman ping summary          |
| GET    | `/api/locations/geofence-events`      | Merchant   | Working-area crossings             |
| GET    | `/api/locations/:employeeId`          | Both       | Location history                   |
| GET    | `/api/audit`                          | Merchant   | This merchant's audit trail        |
| GET    | `/api/audit/actions`                  | Merchant   | The action vocabulary, for filters |
| GET    | `/uploads/*`                          | Signature  | Storefront photo, signed and expiring |
| GET    | `/api/health`                         | —          | Health check                       |

## Request limits

| Limit | Value | Why |
|---|---|---|
| JSON body | 256 KB | The largest real body is a 200-line order at ~12 KB |
| Order lines | 200 | Each line is a round trip inside one open transaction |
| Line quantity | 100,000 | The column is an `INT`; past it Postgres overflowed into a 500 |
| Bundle components | 100 | A bundle is a kit, not a catalogue |
| Location batch | 200 | |
| Uploaded image | 5 MB, JPEG only | Checked by magic bytes, not the declared type |

Oversized bodies return `413`, malformed JSON returns `400`.

## Project Structure

```
src/
├── config/        — Database, env validation
├── controllers/   — Request handlers
├── models/        — Database queries
├── routes/        — Express routers
├── middleware/    — Auth, rate limiting, validation, time restriction
├── utils/
│   └── storage/   — local | s3 drivers behind one interface
└── app.js         — Entry point
```
