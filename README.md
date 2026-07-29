# 📍 B2B Salesman Tracking & Inventory Management System

A full-stack system for merchants to manage their sales force, track real-time locations, and handle inventory ordering.

## System Architecture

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

## Tech Stack

| Component       | Technology                        |
|-----------------|-----------------------------------|
| Backend API     | Node.js + Express.js              |
| Database        | PostgreSQL (local / Supabase)     |
| Merchant Web    | Next.js (React)                   |
| Android App     | React Native (Expo)               |
| Auth            | JWT + bcrypt                      |
| Real-time       | Socket.io                          |
| Maps            | Mapbox GL JS (web), react-native-maps (mobile) |
| **Containers**  | **Docker + Docker Compose**       |

## Features

### Merchant Dashboard (Web)
- 📊 **Live Dashboard** — real-time overview with key stats
- 🗺️ **Live Map View** — see all active salesmen's locations on a Mapbox map
- 👥 **Employee Management** — create salesman accounts with auto-generated codes & passwords
- 📦 **Inventory Management** — add, edit, delete products with stock tracking
- 📋 **Order Management** — view all orders, update statuses
- ⏰ **Time Restrictions** — configure when salesmen can log in

### Salesman Mobile App (Android)
- 🔐 **Secure Login** — phone number + password authentication
- 🔑 **Employee Code Lookup** — retrieve your code by phone number
- 📍 **Background Location Tracking** — reports every 5 minutes (offline queue support)
- 📦 **Inventory Browsing** — view available products with stock levels
- 🛒 **Order Placement** — place orders that atomically reduce inventory
- 📋 **Order History** — view past orders with status
- 🗺️ **Live Map** — see your current tracked location
- 📡 **Offline Support** — locations queued when offline, sent when back online

### Backend API
- 🔒 **JWT Authentication** — separate roles for merchant & employee
- 🕐 **Server-side Time Restriction** — login/location tracking restricted before configured time
- 📍 **Location Tracking API** — single & batch endpoint with history
- 📦 **Atomic Order Processing** — stock deduction + order creation in a single transaction
- 🔌 **Socket.io** — real-time location updates to merchant dashboard
- 🗄️ **PostgreSQL** — 7 tables with proper foreign keys and indexes
- 📋 **Auto Table Creation** — tables created on first startup

## Project Structure

```
salesman-tracker-project/
├── backend-server/          # Node.js + Express REST API
│   ├── src/
│   │   ├── config/          # Database & env config
│   │   ├── controllers/     # Route handlers
│   │   ├── models/          # DB query functions
│   │   ├── routes/          # Express routers
│   │   ├── middleware/      # Auth & time restriction
│   │   └── utils/           # JWT, hashing, code generation
│   ├── Dockerfile           # Multi-stage Docker build
│   ├── .dockerignore
│   ├── .env.example
│   └── package.json
│
├── salesman-android-app/    # React Native (Expo) app
│   ├── src/
│   │   ├── screens/         # Login, Inventory, Order, Map, etc.
│   │   ├── services/        # API client, auth, location services
│   │   ├── location/        # Background location tracker
│   │   ├── navigation/      # Stack & Tab navigation
│   │   └── App.js
│   └── package.json
│
├── merchant-website/         # Next.js merchant dashboard
│   ├── pages/               # login, dashboard, inventory, employees
│   ├── components/          # MapView, EmployeeCard, InventoryTable, Layout
│   ├── services/            # API client
│   ├── styles/              # Global CSS
│   ├── Dockerfile           # Multi-stage Docker build
│   ├── .dockerignore
│   └── package.json
│
├── docker-compose.yml       # Base: PostgreSQL + Backend
├── docker-compose.override.yml  # Auto-merge: adds Frontend (dev)
├── docker-compose.prod.yml  # Production: full stack with health checks
├── .env.prod.example        # Production environment template
│
└── docs/                    # Documentation
    ├── er-diagram.md        # Database schema & relationships
    ├── api-documentation.md # Full API reference
    └── setup-instructions.md # How to run everything
```

## Quick Start

### Option A: Docker (Recommended — One Command)

> **Prerequisite:** [Docker Desktop](https://www.docker.com/products/docker-desktop/) or Docker Engine + Compose.

```bash
# Start PostgreSQL + Backend + Frontend with one command
docker compose up -d
```

That's it! The backend connects to PostgreSQL automatically via the internal Docker network (no `.env` file needed).

| Service       | URL                          |
|---------------|------------------------------|
| Merchant Web  | `http://localhost:3000`      |
| Backend API   | `http://localhost:5000`      |
| PostgreSQL    | `localhost:5432`             |

> **Mapbox:** To see the live map, set your token before starting:
> ```bash
> # macOS / Linux / Git Bash
> NEXT_PUBLIC_MAPBOX_TOKEN=pk.your-token docker compose up -d
>
> # Windows cmd
> set NEXT_PUBLIC_MAPBOX_TOKEN=pk.your-token && docker compose up -d
>
> # Windows PowerShell
> $env:NEXT_PUBLIC_MAPBOX_TOKEN="pk.your-token"; docker compose up -d
> ```
> Get a free token at [mapbox.com](https://www.mapbox.com).
> *Already started without a token? Update `docker-compose.override.yml` or re-run with the env var — Docker recreates the frontend container automatically.*

**Useful commands:**
```bash
# View logs
docker compose logs -f

# Run backend tests inside the container
docker compose exec backend npm test

# Stop everything
docker compose down

# Fresh start (delete database volume)
docker compose down -v
```

---

### Option B: Manual Setup

#### 1. Database
```bash
# Create a PostgreSQL database
createdb salesman_tracker
```

#### 2. Backend
```bash
cd backend-server
npm install
cp .env.example .env
# Edit .env with your DATABASE_URL
npm run dev
```

#### 3. Merchant Website
```bash
cd merchant-website
npm install
# Set NEXT_PUBLIC_API_URL=http://localhost:5000/api
# Set NEXT_PUBLIC_MAPBOX_TOKEN=your-token
npm run dev
```

#### 4. Android App
```bash
cd salesman-android-app
npm install
# Update API_URL in src/services/api.js
npm start
# Press 'a' for Android
```

#### 5. Open the web app
Visit `http://localhost:3000` → Register a merchant → Create employees → Add inventory → View live tracking!

## Environment Variables

| Variable                    | Description                      | Required | Used By      |
|-----------------------------|----------------------------------|----------|-------------|
| `DATABASE_URL`              | PostgreSQL connection string     | ✅ Yes   | Backend      |
| `JWT_SECRET`                | Secret key for JWT tokens        | ✅ Yes   | Backend      |
| `PORT`                      | Backend server port (default 5000)| No      | Backend      |
| `NEXT_PUBLIC_API_URL`       | Backend URL for the frontend     | No       | Frontend     |
| `NEXT_PUBLIC_MAPBOX_TOKEN`  | Mapbox token for maps            | Optional | Frontend     |

## API Documentation

See [docs/api-documentation.md](docs/api-documentation.md) for the complete API reference — including pagination query parameters (`page`, `limit`, `status`) for inventory, employees, orders, and location logs endpoints.

## Database Schema

See [docs/er-diagram.md](docs/er-diagram.md) for the entity relationship diagram.

## Setup Guide

See [docs/setup-instructions.md](docs/setup-instructions.md) for detailed setup instructions.

## Production Deployment

```bash
# 1. Configure secrets
cp .env.prod.example .env
# Edit JWT_SECRET, NEXT_PUBLIC_API_URL, etc.

# 2. Build and deploy
docker compose -f docker-compose.prod.yml up -d --build
```

See [docker-compose.prod.yml](./docker-compose.prod.yml) for the full production configuration.

## License

MIT
