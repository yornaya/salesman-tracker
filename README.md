# 📍 B2B Salesman Tracking & Inventory Management System

A full-stack system for a merchant to run a field sales team: a catalogue of
parts, services and bundles, orders placed on the road, and live location
tracking with per-salesman working areas.

## System Architecture

```
┌─────────────────┐     ┌──────────────────┐     ┌─────────────────┐
│  Merchant       │     │  Node.js/Express │     │  PostgreSQL 16  │
│  Website        │◄───►│  REST API        │◄───►│  15 tables      │
│  (Next.js 16)   │ BFF │  (Port 5000)     │     │                 │
└─────────────────┘     └───────┬──────────┘     └─────────────────┘
        │                       │
        │ same-origin           │ Socket.io
        │ /api/backend/*        │
        ▼                       │
   HttpOnly cookie     ┌────────┴────────┐
   (token never        │  Salesman       │
    reaches page JS)   │  Android App    │
                       │  (Expo / RN)    │
                       └─────────────────┘
```

The dashboard never holds an API token in JavaScript. It talks to its own
Next.js routes under `/api/backend/*`, which attach the credential server-side
from an HttpOnly cookie. The Android app uses a bearer token held in the
Android Keystore.

## Tech Stack

| Component       | Technology                                        |
|-----------------|---------------------------------------------------|
| Backend API     | Node.js + Express 4                               |
| Database        | PostgreSQL 16                                     |
| Merchant Web    | Next.js 16 + React 19                             |
| Android App     | React Native 0.81 (Expo SDK 54)                   |
| Auth            | JWT + bcrypt, versioned for revocation            |
| Real-time       | Socket.io (scoped, short-lived handshake tokens)  |
| Maps            | Mapbox GL JS (web), react-native-maps (mobile)    |
| File storage    | Local disk or any S3-compatible bucket            |
| Containers      | Docker + Docker Compose                           |

## Features

### Merchant Dashboard (Web)
- 📊 **Live dashboard** — key stats, plus a standing banner for any salesman outside their working area
- 🗺️ **Live map** — every tracked salesman, updating over Socket.io
- 👥 **Salesman management** — accounts with generated codes and passwords, suspend/reactivate, password reset
- 🧭 **Per-salesman geofence** — draw a working area on a map; both sides are alerted on a breach
- 📦 **Catalogue** — products, services and bundles, grouped by category at all times
- 📋 **Orders** — polymorphic lines (product, service or bundle), status workflow, remarks
- 🏪 **Clients** — storefront photos, map-picked locations, archive instead of delete
- 🧾 **Audit trail** — who deleted, suspended or reset what, and when
- ⏰ **Time restrictions** — configure when salesmen may sign in

### Salesman Mobile App (Android)
- 🔐 **Login** — phone number + password, with employee code when a number serves two merchants
- 📍 **Background tracking** — reports every 30 seconds, with an offline queue
- 🧭 **Working-area alerts** — pinned notification and an on-screen warning when outside
- ⏱️ **On-duty timer** — today and the past week, counted per calendar day
- 📦 **Catalogue** — the same products, services and bundles the merchant sees
- 🛒 **Order placement** — atomic stock deduction, optional remarks
- 📋 **Order history**

### Backend API
- 🔒 **JWT auth** — separate merchant and salesman roles, revocable by bumping a per-account token version
- 🛡️ **Password policy** — 12-character minimum, checked against the Have I Been Pwned corpus
- 🐢 **Login throttling** — per-account exponential backoff on top of per-identity rate limiting
- 🕐 **Time restriction** — enforced server-side, in the merchant's timezone
- 📍 **Location API** — single and batch reporting, history, geofence evaluation
- 📦 **Atomic orders** — stock deduction and order creation in one transaction, restored on cancel
- 🔗 **Expiring image URLs** — storefront photos are signed and time-bounded
- 🗄️ **PostgreSQL** — 15 tables, migrations applied on startup under an advisory lock

## Project Structure

```
salesman-tracker-project/
├── backend-server/              # Node.js + Express REST API
│   ├── migrations/              # Numbered SQL, applied once on startup
│   ├── scripts/
│   │   └── reset-merchant-password.js   # The only way back in for a locked-out merchant
│   ├── src/
│   │   ├── config/              # Database & env validation
│   │   ├── controllers/         # Route handlers
│   │   ├── models/              # DB query functions
│   │   ├── routes/              # Express routers
│   │   ├── middleware/          # Auth, rate limiting, validation, time restriction
│   │   └── utils/
│   │       └── storage/         # local | s3 drivers behind one interface
│   └── tests/                   # 374 tests
│
├── merchant-website/            # Next.js merchant dashboard
│   ├── pages/
│   │   └── api/                 # BFF: session cookie + same-origin proxy
│   │       ├── auth/            # login, logout, socket-ticket
│   │       └── backend/         # [...path] proxy to the API
│   ├── components/
│   ├── lib/
│   │   └── server/              # Server-only: session cookie, internal API URL
│   └── __tests__/               # 154 tests
│
├── salesman-android-app/        # React Native (Expo) app
│   ├── src/
│   │   ├── screens/
│   │   ├── services/            # API client, auth (SecureStore), location
│   │   ├── location/            # Background tracker
│   │   └── utils/               # On-duty time accounting
│   ├── app.config.js            # Dynamic config (blocks cleartext in release)
│   └── __tests__/               # 146 tests
│
├── docker-compose.yml           # Base: PostgreSQL + Backend
├── docker-compose.override.yml  # Auto-merged: adds the frontend (dev)
├── docker-compose.prod.yml      # Production: full stack with health checks
│
└── docs/
    ├── api-documentation.md
    ├── architecture-and-explanation.md
    ├── audit-findings.md
    ├── er-diagram.md
    ├── setup-instructions.md
    └── testing-guide.md
```

## Quick Start

### Option A: Docker (recommended)

> **Prerequisite:** [Docker Desktop](https://www.docker.com/products/docker-desktop/) or Docker Engine + Compose.

```bash
docker compose up -d
```

| Service       | URL                          |
|---------------|------------------------------|
| Merchant Web  | `http://localhost:3000`      |
| Backend API   | `http://localhost:5000`      |
| PostgreSQL    | `localhost:5432`             |

`JWT_SECRET` must be set — the compose file refuses to start without it. Put it
in a root `.env`:

```bash
echo "JWT_SECRET=$(node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))")" > .env
```

> **Mapbox:** add `NEXT_PUBLIC_MAPBOX_TOKEN=pk.your-token` to the same `.env`
> to enable the maps. Get a free token at [mapbox.com](https://www.mapbox.com).

**Useful commands:**
```bash
docker compose logs -f                       # View logs
docker compose exec backend npm test         # Run backend tests in the container
docker compose down                          # Stop
docker compose down -v                       # Fresh start (deletes the database)

# Recover a merchant who has forgotten their password
docker compose exec backend node scripts/reset-merchant-password.js --list
```

### Option B: Manual setup

See [docs/setup-instructions.md](docs/setup-instructions.md) — it covers the
per-project steps and the environment variables each one needs.

## Environment Variables

| Variable                    | Description                                          | Required | Used by  |
|-----------------------------|------------------------------------------------------|----------|----------|
| `DATABASE_URL`              | PostgreSQL connection string                          | ✅        | Backend  |
| `JWT_SECRET`                | Signing key. Production refuses to start without a real one of 32+ characters | ✅ | Backend |
| `JWT_EXPIRES_IN`            | Token lifetime (default `7d`)                         | No       | Backend  |
| `PORT`                      | Backend port (default `5000`)                         | No       | Backend  |
| `CORS_ORIGIN`               | Comma-separated origins. Production denies all if unset | No     | Backend  |
| `STORAGE_DRIVER`            | `local` (default) or `s3`                             | No       | Backend  |
| `S3_BUCKET` and friends     | Required when `STORAGE_DRIVER=s3` — see `.env.example`| No       | Backend  |
| `NEXT_PUBLIC_API_URL`       | API address **as the browser sees it**                | No       | Website  |
| `API_INTERNAL_URL`          | API address as the Next **server** sees it (Docker)   | No       | Website  |
| `NEXT_PUBLIC_MAPBOX_TOKEN`  | Mapbox token                                          | Optional | Website  |
| `EXPO_PUBLIC_API_URL`       | API address for the app. Release builds must use `https://` | No | Android |

## Documentation

| Document | What it covers |
|---|---|
| [api-documentation.md](docs/api-documentation.md) | Every endpoint, with request and response shapes |
| [architecture-and-explanation.md](docs/architecture-and-explanation.md) | How auth, storage, orders and tracking actually work, and why |
| [er-diagram.md](docs/er-diagram.md) | Tables, columns and relationships |
| [setup-instructions.md](docs/setup-instructions.md) | Running it locally and in production |
| [testing-guide.md](docs/testing-guide.md) | Test layout and how to run each suite |
| [audit-findings.md](docs/audit-findings.md) | Two security audits and what came of them |

## Production Deployment

```bash
cp .env.prod.example .env
# Set JWT_SECRET to a real random value, plus NEXT_PUBLIC_API_URL and CORS_ORIGIN
docker compose -f docker-compose.prod.yml up -d --build
```

The backend validates its environment at startup and refuses to run in
production with a missing, short, or example `JWT_SECRET`.

## License

MIT
