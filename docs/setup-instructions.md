# Setup Instructions

Complete guide to setting up and running the B2B Salesman Tracking & Inventory Management System locally.

---

## Prerequisites

### Docker (Recommended)
- **Docker Desktop** or **Docker Engine** + **Docker Compose** — [Get Docker](https://docs.docker.com/get-docker/)
- **Mapbox account** (free tier): [mapbox.com](https://www.mapbox.com) — for the live map

### Manual Setup (Alternative)
- **Node.js** >= 18
- **PostgreSQL** >= 14 (local or [Supabase](https://supabase.com) hosted)
- **npm** or **yarn**
- **Expo CLI** (for Android app): `npm install -g expo-cli`
- **Mapbox account** (free tier): [mapbox.com](https://www.mapbox.com)

---

## 0. Docker Setup (Recommended)

> This is the fastest way to run the entire backend + frontend stack.
> Skip to [Section 1](#1-database-setup) if you prefer to install PostgreSQL and Node.js directly.

### Prerequisites

Make sure you have [Docker Desktop](https://www.docker.com/products/docker-desktop/) installed (or Docker Engine + Compose on Linux).

### Start Everything

```bash
# From the project root
cd salesman-tracker-project

# Start all services in the background
docker compose up -d
```

This starts three containers:

| Service    | Container Name             | URL                          | Hot-Reload |
|------------|----------------------------|------------------------------|------------|
| PostgreSQL | `salesman-tracker-db-dev`      | `localhost:5432`         | —          |
| Backend    | `salesman-tracker-backend-dev` | `http://localhost:5000`  | ✅ nodemon |
| Frontend   | `salesman-tracker-frontend-dev`| `http://localhost:3000`  | ✅ Next.js |

> Dev containers and the `pgdata-dev` volume are suffixed `-dev` so they can
> never collide with a production stack started from `docker-compose.prod.yml`.

### Verify It's Running

```bash
# Check all container statuses
docker compose ps

# Test the backend health endpoint
curl http://localhost:5000/api/health
# {"status":"ok","database":"connected","timestamp":"...","uptime":...,"environment":"development"}
#
# Returns 503 with "status":"degraded" and "database":"disconnected" if the
# database is unreachable.

# View live logs from all services
docker compose logs -f
```

### Enable Live Maps (Optional)

The map requires a Mapbox token. Get a free one at [mapbox.com](https://www.mapbox.com), then pass it when starting:

```bash
NEXT_PUBLIC_MAPBOX_TOKEN=pk.your-token-here docker compose up -d
```

Or add it to `docker-compose.override.yml` under `frontend.environment.NEXT_PUBLIC_MAPBOX_TOKEN`.

### Production Deployment

For production, use the dedicated compose file:

```bash
# 1. Create .env with your secrets
cp .env.prod.example .env
# Edit .env — set JWT_SECRET, NEXT_PUBLIC_API_URL, etc.

# 2. Build and start (uses production target, no volume mounts)
docker compose -f docker-compose.prod.yml up -d --build
```

This uses the `production` stage of the multi-stage Dockerfiles, with health checks, no source volume mounts, and no hot-reload. See [docker-compose.prod.yml](../docker-compose.prod.yml) for the full configuration.

### Useful Docker Commands

```bash
# Run backend unit tests
docker compose exec backend npm test

# Open a shell inside the backend container
docker compose exec backend sh

# Open a shell inside the frontend container
docker compose exec frontend sh

# Rebuild images after dependency changes (package.json)
docker compose build

# Stop containers (data persists in volumes)
docker compose down

# Full reset — deletes database data
docker compose down -v
```

### How It Works

- The **backend** waits for PostgreSQL to be healthy before starting (healthcheck ensures the DB is ready).
- The **frontend** depends on the backend, so it starts after it.
- **Source code** is volume-mounted, so every edit you make triggers an automatic reload (nodemon for the backend, Next.js HMR for the frontend).
- **Database data** is stored in a named Docker volume (`pgdata-dev`) that survives restarts.
- **A root `.env` file IS required.** `docker-compose.yml` declares
  `JWT_SECRET: "${JWT_SECRET:?Set JWT_SECRET in your .env file}"`, so
  `docker compose up` aborts before starting anything if it is missing:

  ```bash
  # From the project root, before your first `docker compose up`:
  printf 'JWT_SECRET=%s
' "$(openssl rand -hex 32)" > .env
  ```

  Everything else has a default in the compose file. See `.env.prod.example`
  for the full list of variables a production deploy accepts.

---

## 1. Database Setup (Manual)

### Option A: Local PostgreSQL

1. Install PostgreSQL on your machine
2. Create a database:
   ```bash
   createdb salesman_tracker
   ```
3. Your connection string will be:
   ```
   postgresql://postgres:your-password@localhost:5432/salesman_tracker
   ```

### Option B: Supabase (Cloud)

1. Create a free account at [supabase.com](https://supabase.com)
2. Create a new project
3. Copy the connection string from Project Settings → Database
4. Tables are auto-created when the backend starts

---

## 2. Backend Server

```bash
cd backend-server
npm install
cp .env.example .env
```

### Configure `.env`:

```env
DATABASE_URL=postgresql://postgres:password@localhost:5432/salesman_tracker
JWT_SECRET=your-secret-key-change-in-production
PORT=5000
```

### Start:

```bash
npm run dev
```

The server starts at `http://localhost:5000`. Tables are auto-created on first run.

### Verify:

```bash
curl http://localhost:5000/api/health
# {"status":"ok","timestamp":"...","uptime":...}
```

---

## 3. Merchant Website (Next.js)

```bash
cd merchant-website
npm install
```

### Configure Environment:

Create `.env.local`:

```env
NEXT_PUBLIC_API_URL=http://localhost:5000/api
NEXT_PUBLIC_MAPBOX_TOKEN=your-mapbox-token
```

### Start:

```bash
npm run dev
```

Open `http://localhost:3000` in your browser.

### First Steps:

1. Register a merchant account at `/login`
2. Create employees (salesmen) at `/employees`
3. Add inventory items at `/inventory`
4. View live tracking at `/dashboard`

---

## 4. Android App (React Native / Expo)

```bash
cd salesman-android-app
npm install
```

### Configure API URL:

The app reads `EXPO_PUBLIC_API_URL` — do not edit `src/services/api.js`.
Only variables prefixed `EXPO_PUBLIC_` are inlined by Expo.

For local development, copy `.env.example` to `.env` and set:

- **Android Emulator:** `EXPO_PUBLIC_API_URL=http://10.0.2.2:5000/api`
- **Physical Device:** your machine's LAN IP, e.g. `http://192.168.x.x:5000/api`

For release builds, EAS ignores `.env` entirely — set the value per profile in
the `env` block of `eas.json`:

```json
"production": { "env": { "EXPO_PUBLIC_API_URL": "https://api.yourdomain.com/api" } }
```

### Start:

```bash
npm start
# Then press 'a' for Android
```

### Using the App:

1. Get employee credentials from the merchant website (Employees page)
2. Log in with phone number and password
3. Enable background location tracking from the Map tab
4. Browse inventory and place orders

---

## Architecture Overview

```
┌─────────────────┐     ┌─────────────────┐     ┌─────────────────┐
│  Merchant       │     │  Node.js/Express │     │  PostgreSQL     │
│  Website        │◄───►│  REST API        │◄───►│  Database       │
│  (Next.js)      │     │  (Port 5000)     │     │                 │
└─────────────────┘     └───────┬─────────┘     └─────────────────┘
                                │
┌─────────────────┐             │ Socket.io
│  Salesman       │◄────────────┘
│  Android App    │
│  (React Native) │
└─────────────────┘
```

---

## Real-time Updates

The backend uses **Socket.io** for real-time location updates.

- Merchants join a room: `merchant-{merchantId}`
- When an employee reports a location, the server emits a `location:update` event to the merchant's room
- The `location:update` payload carries the persisted row's `logId`, so the
  dashboard can recognise a live ping it later refetches instead of showing it twice
- The merchant dashboard subscribes to Socket.io events and also polls as a
  fallback: order/inventory counts every 60 seconds, salesman locations every
  120 seconds (`pages/dashboard.js`)

---

## Troubleshooting

### "ECONNREFUSED" on database connection
- Ensure PostgreSQL is running
- Verify `DATABASE_URL` in `.env`

### CORS errors in the browser
- The backend has CORS enabled for all origins in development
- For production, restrict the origin in `app.js`

### Location not updating on Android
- Ensure background location permission is granted
- On Android 12+, enable "Allow all the time" location permission
- Check that battery optimization is disabled for the app

### "Table does not exist" errors
- Migrations in `backend-server/migrations/` run automatically on backend startup
- Check the console for `📊 Database tables ready` and the per-file
  `✅ Migration applied: <name>.sql` lines
- To run them manually from `backend-server/`:

  ```bash
  node -e "require('./src/config/db').runMigrations().then(()=>process.exit(0))"
  ```

- Applied migrations are tracked in the `_migrations` table; a session-level
  advisory lock stops two replicas from applying the same file at once
