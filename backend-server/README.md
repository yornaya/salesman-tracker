# Salesman Tracker — Backend Server

Node.js + Express.js REST API for the B2B Salesman Tracking & Inventory Management System.

## Tech Stack

- **Runtime:** Node.js
- **Framework:** Express.js
- **Database:** PostgreSQL
- **Auth:** JWT + bcrypt
- **Real-time:** Socket.io
- **Maps support:** Mapbox (via API)

## Getting Started

### Prerequisites

- Node.js >= 18
- PostgreSQL >= 14
- npm or yarn

### Installation

```bash
cd backend-server
npm install
```

### Configuration

1. Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```

2. Fill in your environment variables:
   - `DATABASE_URL` — PostgreSQL connection string
   - `JWT_SECRET` — Secret key for signing tokens

### Database

Tables are auto-created on first startup. To manually initialise:

```bash
node src/config/db.js
```

### Run

```bash
# Development (with auto-reload)
npm run dev

# Production
npm start
```

The server starts on `http://localhost:5000` (configurable via `PORT` env).

## API Endpoints

| Method | Endpoint                              | Auth       | Description                        |
|--------|---------------------------------------|------------|------------------------------------|
| POST   | `/api/auth/merchant/register`         | —          | Register a new merchant            |
| POST   | `/api/auth/merchant/login`            | —          | Merchant login                     |
| PATCH  | `/api/auth/merchant/password`         | Merchant   | Change own password                |
| POST   | `/api/auth/employee/login`            | —          | Employee login                     |
| POST   | `/api/auth/employee/code`             | —          | Get own employee code (phone + password) |
| PATCH  | `/api/auth/employee/password`         | Employee   | Change own password                |
| PUT    | `/api/auth/employee/profile`          | Employee   | Update own name/phone              |
| POST   | `/api/employees`                      | Merchant   | Create a new employee              |
| GET    | `/api/employees`                      | Merchant   | List all employees                 |
| GET    | `/api/employees/locations`            | Merchant   | Latest locations for all active    |
| GET    | `/api/employees/:id`                  | Merchant   | Get one employee                   |
| PUT    | `/api/employees/:id`                  | Merchant   | Update name / phone / region       |
| PATCH  | `/api/employees/:id/status`           | Merchant   | Update employee status             |
| DELETE | `/api/employees/:id`                  | Merchant   | Delete employee                    |
| POST   | `/api/employees/:id/reset-password`   | Merchant   | Issue a new random password        |
| GET    | `/api/inventory`                      | Both       | List inventory                     |
| GET    | `/api/inventory/:id`                  | Both       | Get one product                    |
| POST   | `/api/inventory`                      | Merchant   | Add product                        |
| PUT    | `/api/inventory/:id`                  | Merchant   | Update product                     |
| DELETE | `/api/inventory/:id`                  | Merchant   | Delete product                     |
| POST   | `/api/orders`                         | Employee   | Place an order                     |
| GET    | `/api/orders/my-orders`               | Employee   | Employee's orders                  |
| GET    | `/api/orders/my-stats`                | Employee   | Own order counts and values        |
| GET    | `/api/orders`                         | Merchant   | All orders                         |
| GET    | `/api/orders/stats`                   | Merchant   | Order counts for the dashboard     |
| GET    | `/api/orders/:id`                     | Both       | Order detail + status timeline     |
| PATCH  | `/api/orders/:id/status`              | Merchant   | Update order status                |
| PUT    | `/api/orders/:id`                     | Merchant   | Edit a pending/confirmed order     |
| DELETE | `/api/orders/:id`                     | Merchant   | Delete a delivered/cancelled order |
| POST   | `/api/locations`                      | Employee   | Report location                    |
| POST   | `/api/locations/batch`                | Employee   | Batch report locations             |
| GET    | `/api/locations/recent`               | Merchant   | Recent pings across the team       |
| GET    | `/api/locations/:employeeId`          | Both       | Get location history               |
| GET    | `/api/health`                         | —          | Health check                       |

## Project Structure

```
src/
├── config/        — Database, env config
├── controllers/   — Request handlers
├── models/        — Database queries
├── routes/        — Express routers
├── middleware/     — Auth, time restriction
├── utils/         — Helpers (JWT, hashing, code generation)
└── app.js         — Entry point
```
