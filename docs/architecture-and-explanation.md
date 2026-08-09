# 📍 Salesman Tracker — Complete Architecture Guide

> **A full-stack B2B system for merchants to manage their sales force, track real-time locations, and handle inventory ordering.**

---

## 🧭 Table of Contents

1. [What Does This System Do? (Layman's Overview)](#-what-does-this-system-do-laymans-overview)
2. [Tech Stack](#-tech-stack)
3. [How the Pieces Talk to Each Other](#-how-the-pieces-talk-to-each-other)
4. [Project File Map](#-project-file-map)
5. [The Database (PostgreSQL)](#-the-database-postgresql)
6. [The Backend (Node.js + Express)](#-the-backend-nodejs--express)
7. [The Merchant Website (Next.js)](#-the-merchant-website-nextjs)
8. [The Android App (React Native / Expo)](#-the-android-app-react-native--expo)
9. [Docker & Deployment](#-docker--deployment)
10. [How Data Flows Through the System](#-how-data-flows-through-the-system)

---

## 🧒 What Does This System Do? (Layman's Overview)

Imagine you own a **wholesale distribution business**. You have **5 salesmen** who go out every day to visit shopkeepers, take orders, and deliver products.

**Before this system:**
- You don't know where your salesmen are during the day
- Orders are written on paper and entered manually later
- You don't know how much stock each salesman has sold
- You can't see real-time progress

**With this system:**

### You (The Merchant) Get a Website
| Feature | What it does |
|---------|-------------|
| **Live Map** | See all your salesmen as moving dots on a map — know exactly where they are |
| **Employee Management** | Create salesman accounts, assign regions, edit details |
| **Inventory Management** | Add products (e.g., "Coca-Cola 250ml — ₹20"), update stock, add/remove items |
| **Order Dashboard** | See every order placed, change status (pending → confirmed → shipped → delivered) |
| **Location Log** | See a live feed of every location ping from your salesmen, clickable to navigate to that spot |

### Your Salesmen Get an Android App
| Feature | What it does |
|---------|-------------|
| **Login** | Sign in with phone number + password |
| **Start/Stop Tracking** | Press "Start" to begin sharing their location; the merchant sees them on the map |
| **Active Timer** | Shows "Active Today: 02:35:12" — tracks how long they've been on duty (resets at midnight) |
| **Inventory Lookup** | Search and browse products the merchant has in stock |
| **Place Orders** | Select products, pick quantities, enter client details, and place an order — all in one go |
| **Order History** | See past orders and their status (pending, shipped, delivered, etc.) |
| **Performance Summary** | See total order count and total value (₹) for today, this week, and this month |

### How It All Connects

```
┌──────────────────────┐
│   MERCHANT WEBSITE   │  ◄── The merchant opens in a browser
│   (Next.js)          │
│   localhost:3000     │
└────────┬─────────────┘
         │  REST API (HTTP)
         ▼
┌──────────────────────┐          ┌──────────────────────┐
│   BACKEND SERVER     │◄────────►│   POSTGRESQL         │
│   (Node.js + Express)│  Reads/  │   DATABASE            │
│   localhost:5000     │  Writes  │   (Port 5432)         │
└────────┬─────────────┘          └──────────────────────┘
         │  REST API + Socket.io (real-time)
         ▼
┌──────────────────────┐
│   ANDROID APP        │  ◄── Each salesman carries this
│   (React Native)     │      on their phone
└──────────────────────┘
```

**Real-time magic:** When a salesman presses "Start" on their Android app, their phone sends location pings to the backend every 30 seconds. The backend instantly pushes those coordinates to the merchant's website via Socket.io — so the merchant sees the salesman moving on the map **in real time**, without having to refresh the page.

---

## 🛠️ Tech Stack

Here's every technology used in this project and what it does:

### Backend (`backend-server/`)

| Technology | Version | Purpose |
|-----------|---------|---------|
| **Node.js** | ≥ 18 | JavaScript runtime — runs the server |
| **Express.js** | 4.18 | Web framework — handles HTTP requests and routing |
| **PostgreSQL** | 16 | Relational database — stores all data |
| **pg** (node-postgres) | 8.11 | Database driver — lets Node.js talk to PostgreSQL |
| **JWT (jsonwebtoken)** | 9.0 | Authentication — issues and verifies login tokens |
| **bcryptjs** | 2.4 | Password hashing — securely stores passwords |
| **Socket.io** | 4.7 | Real-time bidirectional communication — pushes locations to the website |
| **express-validator** | 7.0 | Input validation — checks that incoming data is valid before processing |
| **express-rate-limit** | 8.5 | Rate limiting — prevents API abuse (200 requests per 15 min) |
| **helmet** | 7.1 | Security headers — protects against common web vulnerabilities |
| **morgan** | 1.10 | HTTP request logging — records every API call |
| **cors** | 2.8 | Cross-Origin Resource Sharing — controls which domains can call the API |
| **dotenv** | 16.3 | Environment variables — loads config from `.env` files |
| **uuid** | 9.0 | UUID generation — creates unique IDs for database records |

### Merchant Website (`merchant-website/`)

| Technology | Version | Purpose |
|-----------|---------|---------|
| **Next.js** | 14.1 | React framework — server-side rendering, routing, fast builds |
| **React** | 18.2 | UI library — builds interactive user interfaces |
| **axios** | 1.6 | HTTP client — calls the backend API |
| **mapbox-gl** | 3.1 | Map rendering — displays interactive maps with salesman locations |
| **socket.io-client** | 4.8 | WebSocket client — receives real-time location updates from the backend |
| **js-cookie** | 3.0 | Cookie management — stores login tokens in the browser |
| **react-hot-toast** | 2.4 | Toast notifications — shows success/error popups |
| **date-fns** | 3.3 | Date utilities — formats dates and times |

### Android App (`salesman-android-app/`)

| Technology | Version | Purpose |
|-----------|---------|---------|
| **React Native** | 0.81 | Mobile framework — builds native Android apps using JavaScript |
| **Expo** | 54 | Development platform — simplifies building and testing React Native apps |
| **react-native-maps** | 1.20 | Map component — displays maps with the salesman's current location |
| **expo-location** | 19.0 | Location services — gets GPS coordinates from the phone |
| **expo-task-manager** | 14.0 | Background tasks — runs location tracking even when the app is minimized |
| **axios** | 1.6 | HTTP client — calls the backend API |
| **@react-navigation** | 6.x | Navigation — handles screen transitions (Login → Home → etc.) |
| **@react-native-async-storage** | 2.2 | Local storage — saves tokens, tracking history, and offline data |
| **expo-clipboard** | 8.0 | Clipboard — copy employee codes to clipboard |

### Infrastructure

| Technology | Purpose |
|-----------|---------|
| **Docker** | Containerisation — packages every service into isolated containers |
| **Docker Compose** | Multi-service orchestration — starts everything with one command |
| **Railway** | (optional) Cloud deployment platform — hosts the backend in production |
| **Vercel** | (optional) Cloud deployment — hosts the merchant website in production |
| **Jest** | Testing — runs unit and integration tests for the backend |
| **Supertest** | HTTP testing — simulates API calls in tests |
| **React Testing Library** | Component testing — tests frontend components |
| **GitHub Actions** | CI/CD — automatically runs tests on every code push |

---

## 🔗 How the Pieces Talk to Each Other

### Communication Diagram

```
┌──────────────┐           HTTP (REST API)           ┌──────────────┐
│              │  POST /api/auth/merchant/login      │              │
│   MERCHANT   │  GET  /api/employees                │              │
│   WEBSITE    │  POST /api/inventory                │   BACKEND    │
│  (Next.js)   │  PATCH /api/orders/:id/status      │  (Express)   │
│              │──────────────────────────────────►  │              │
│              │◄──────────────────────────────────  │   localhost  │
│  localhost   │         JSON Responses              │   :5000      │
│  :3000       │                                      │              │
│              │   WebSocket (Socket.io)              │              │
│              │◄──────────────────────────────────  │              │
│              │   "employeeLocationUpdate" events    │              │
└──────────────┘                                      └──────┬───────┘
                                                             │
                ┌────────────────────────────────────────────┘
                │ HTTP (REST API)
                ▼
┌──────────────────────────────┐
│                              │
│   ANDROID APP                │
│  (React Native)              │
│                              │
│   POST /api/auth/employee/   │
│   login                      │
│   POST /api/locations        │
│   POST /api/orders           │
│   GET  /api/inventory        │
│   GET  /api/orders/my-orders │
│                              │
└──────────────────────────────┘
```

### Protocol Details

**1. REST API (HTTP/JSON)** — Used by both the website and the app
- The website and app send HTTP requests to the backend
- The backend processes them, queries the database, and sends back JSON
- Example: A salesman submits an order → backend deducts stock atomically → returns the order receipt

**2. WebSockets (Socket.io)** — Used for real-time updates
- The merchant's **website** opens a persistent WebSocket connection to the backend
- When a salesman's **Android app** sends a location ping via REST, the backend emits a `locationUpdate` event through Socket.io
- The website receives it instantly without refreshing
- This is how the map updates in real time

---

## 📁 Project File Map

```
salesman-tracker-project/
├── backend-server/                    # 🖥️ BACKEND (Node.js + Express)
│   ├── src/
│   │   ├── app.js                    # Entry point — starts server, wires everything
│   │   ├── config/
│   │   │   ├── db.js                 # PostgreSQL connection pool & table setup
│   │   │   └── env.js                # Environment variable loading & validation
│   │   ├── controllers/
│   │   │   ├── authController.js     # Register/login for merchants & employees
│   │   │   ├── employeeController.js # CRUD for employees + status management
│   │   │   ├── inventoryController.js# CRUD for products
│   │   │   ├── locationController.js # Report/query location pings
│   │   │   └── orderController.js    # Place orders, update status, get stats
│   │   ├── middleware/
│   │   │   ├── authMiddleware.js     # JWT verification for merchants & employees
│   │   │   ├── rateLimiter.js        # Rate limiting (200 req / 15 min)
│   │   │   ├── timeRestrictionMiddleware.js  # Block login before merchant's start time
│   │   │   └── validators.js         # Input validation rules (express-validator)
│   │   ├── models/
│   │   │   ├── Employee.js           # DB queries for employees table
│   │   │   ├── Inventory.js          # DB queries for inventory table
│   │   │   ├── LocationLog.js        # DB queries for location_logs table
│   │   │   ├── Merchant.js           # DB queries for merchants table
│   │   │   ├── Order.js              # DB queries for orders + order_items tables
│   │   │   └── OrderItem.js          # DB queries for order_items table
│   │   ├── routes/
│   │   │   ├── authRoutes.js         # Route definitions for auth endpoints
│   │   │   ├── employeeRoutes.js     # Route definitions for employee endpoints
│   │   │   ├── inventoryRoutes.js    # Route definitions for inventory endpoints
│   │   │   ├── locationRoutes.js     # Route definitions for location endpoints
│   │   │   └── orderRoutes.js        # Route definitions for order endpoints
│   │   └── utils/
│   │       ├── generateEmployeeCode.js  # Creates random codes like "SLM-A3F8K2"
│   │       ├── hashPassword.js          # Hashes passwords using bcrypt
│   │       └── jwtHelper.js            # Creates and verifies JWT tokens
│   ├── tests/
│   │   ├── api.integration.test.js  # Full HTTP layer, all endpoints
│   │   ├── auth.test.js             # Unit tests for auth
│   │   └── employeeCode.test.js     # Unit tests for code generation
│   ├── .env.example                 # Template for environment variables
│   ├── package.json                 # Dependencies & scripts
│   └── railway.json                 # Railway deployment config
│
├── merchant-website/                 # 🌐 MERCHANT WEBSITE (Next.js)
│   ├── pages/
│   │   ├── _app.js                  # App wrapper — adds toast notifications
│   │   ├── index.js                 # Root page — redirects to login or dashboard
│   │   ├── login.js                 # Merchant login/register page
│   │   ├── dashboard.js             # Main dashboard — stats, map, location log
│   │   ├── employees.js             # Employee management — create, edit, list
│   │   ├── inventory.js             # Inventory management — CRUD products
│   │   └── orders.js                # Order management — view, edit, update, delete
│   ├── components/
│   │   ├── Layout.js                # App shell — sidebar nav + header
│   │   ├── MapView.js               # Embed Mapbox map with salesman markers
│   │   ├── EmployeeCard.js          # Employee card component with edit button
│   │   ├── InventoryTable.js        # Tabular view of inventory items
│   │   └── LocationLogOverlay.js    # Live ping log — clickable location entries
│   ├── services/
│   │   ├── api.js                   # Axios client — all API calls + interceptors
│   │   └── socket.js               # Socket.io client — real-time connection
│   ├── styles/
│   │   └── globals.css              # Global styles + CSS variables + layout
│   ├── .env.example                 # Template for frontend env vars
│   ├── next.config.js               # Next.js configuration
│   └── package.json                 # Dependencies & scripts
│
├── salesman-android-app/            # 📱 ANDROID APP (React Native / Expo)
│   ├── src/
│   │   ├── App.js                   # Entry point — auth restore, init tracking
│   │   ├── navigation/
│   │   │   └── AppNavigator.js      # Navigation — Login → Tabs (Home, Inventory, Orders)
│   │   ├── screens/
│   │   │   ├── LoginScreen.js       # Login with phone + password
│   │   │   ├── MapScreen.js         # HOME TAB — map, Start/Stop, timer, stats, logout
│   │   │   ├── InventoryScreen.js   # Browse/search products with stock levels
│   │   │   ├── OrderScreen.js       # Place new order — multi-item, client details
│   │   │   └── MyOrdersScreen.js    # View past orders with itemised bills
│   │   ├── services/
│   │   │   ├── api.js               # Axios client — all API calls + auth interceptors
│   │   │   ├── authService.js       # Auth persistence (token/employee data in AsyncStorage)
│   │   │   └── locationService.js   # Location permission helper
│   │   └── location/
│   │       └── backgroundLocationTracker.js  # Background GPS tracking with offline queue
│   ├── app.json                     # Expo configuration
│   ├── babel.config.js              # Babel configuration
│   ├── eas.json                     # EAS Build config (for APK generation)
│   └── package.json                 # Dependencies & scripts
│
├── docker-compose.yml               # Base: PostgreSQL + Backend
├── docker-compose.override.yml      # Auto-merge: adds Frontend (Next.js)
├── docker-compose.prod.yml          # Production config (loopback ports, secrets)
│
└── docs/                            # 📚 DOCUMENTATION
    ├── api-documentation.md         # Full API reference with request/response examples
    ├── er-diagram.md                # Database schema with Mermaid diagram
    ├── setup-instructions.md        # How to set up and run the project
    ├── testing-guide.md             # How to run tests
    └── architecture-and-explanation.md  # THIS FILE
```

---

## 🗄️ The Database (PostgreSQL)

The database has **7 domain tables** that store all the data, plus a
`_migrations` table recording which migration files have been applied.

### Entity Relationship Diagram

```
┌──────────────┐       ┌──────────────┐
│   MERCHANTS  │       │  INVENTORY   │
│  (businesses)│──┬────│  (products)  │
└──────┬───────┘  │    └──────────────┘
       │          │
       │          │    ┌──────────────┐
       │          └────│  ORDER_ITEMS │
       │               │  (line items)│
       │               └──────┬───────┘
       │                      │
       ▼                      ▼
┌──────────────┐       ┌──────────────┐
│  EMPLOYEES   │──┬───│    ORDERS    │
│  (salesmen)  │  │   │  (purchases) │
└──────┬───────┘  │   └──────────────┘
       │          │
       │          │
       ▼          │
┌──────────────┐  │
│LOCATION_LOGS │──┘
│  (GPS pings) │
└──────────────┘
```

### What Each Table Stores

| Table | Stores | Example Row |
|-------|--------|-------------|
| **merchants** | Business accounts | `"My Store", owner@email.com, login allowed after 08:00` |
| **employees** | Salesmen profiles | `"Rahul Sharma", +919876543210, code: SLM-A3F8K2, assigned: North District` |
| **inventory** | Products with stock | `"Coca-Cola 250ml", Beverages, qty: 150, price: ₹20.00` |
| **orders** | Order headers | `Client: Ramesh Store, Status: pending, Placed: 10:30 AM` |
| **order_items** | Line items within orders | `Product: Coca-Cola, Qty: 10, Unit price: ₹20.00` |
| **location_logs** | GPS coordinates | `Lat: 28.6123456, Lon: 77.2345678, Time: 10:30 AM` |

### Key Business Rules Enforced by the Database

1. **Cascade delete** — If you delete a merchant, all their employees, inventory, and orders are also deleted
2. **Atomic stock deduction** — When an order is placed, the stock is deducted in the same database transaction. If there isn't enough stock, the entire order fails (no partial orders)
3. **Time restriction** — Employees can only log in after the merchant's configured `login_start_time` (e.g., 8:00 AM)
4. **Unique fields** — Merchant emails, employee phone numbers and employee codes are each unique platform-wide

---

## 🖥️ The Backend (Node.js + Express)

### How a Request Flows Through the Backend

```
                        ┌──────────────────────────┐
   HTTP Request         │       app.js              │
   ──────────────►      │  ┌────────────────────┐   │
   POST /api/orders     │  │ 1. helmet()        │   │  Security headers
                        │  │ 2. cors()          │   │  CORS check
                        │  │ 3. morgan()        │   │  Log request
                        │  │ 4. express.json()  │   │  Parse JSON body
                        │  │ 5. rateLimiter     │   │  200 req / 15 min
                        │  └────────────────────┘   │
                        └──────────┬───────────────┘
                                   ▼
                        ┌──────────────────────────┐
                        │    authMiddleware.js      │
                        │  "Is there a valid JWT    │
                        │   token in the header?"   │
                        └──────────┬───────────────┘
                                   ▼
                        ┌──────────────────────────┐
                        │    validators.js          │
                        │  "Is the request body     │
                        │   valid — does it have    │
                        │   required fields?"       │
                        └──────────┬───────────────┘
                                   ▼
                        ┌──────────────────────────┐
                        │    orderController.js     │
                        │  "Process the order —     │
                        │   deduct stock, create    │
                        │   order and items"        │
                        └──────────┬───────────────┘
                                   ▼
                        ┌──────────────────────────┐
                        │    Order.js (Model)       │
                        │  "Run SQL queries inside  │
                        │   a database transaction" │
                        └──────────┬───────────────┘
                                   ▼
                        ┌──────────────────────────┐
                        │    PostgreSQL             │
                        │  "Row inserted, stock     │
                        │   deducted, done!"        │
                        └──────────────────────────┘
                                   │
                        JSON Response ◄──── Success!
```

### Every Backend Endpoint

| Method | Endpoint | Who Can Call | What It Does |
|--------|----------|-------------|-------------|
| `POST` | `/api/auth/merchant/register` | Anyone | Create a merchant account |
| `POST` | `/api/auth/merchant/login` | Anyone | Merchant login → returns JWT token |
| `POST` | `/api/auth/employee/login` | Anyone | Employee login → returns JWT token |
| `PATCH` | `/api/auth/merchant/password` | Merchant | Change own password |
| `PATCH` | `/api/auth/employee/password` | Employee | Change own password |
| `PUT` | `/api/auth/employee/profile` | Employee | Update own name/phone (not region) |
| `POST` | `/api/employees` | Merchant | Create a new salesman (auto-generates code + password) |
| `GET` | `/api/employees` | Merchant | List all employees |
| `GET` | `/api/employees/:id` | Merchant | Get a single employee's details |
| `PUT` | `/api/employees/:id` | Merchant | Edit employee name, phone, or region |
| `PATCH` | `/api/employees/:id/status` | Merchant | Activate/suspend an employee |
| `DELETE` | `/api/employees/:id` | Merchant | Remove an employee |
| `POST` | `/api/employees/:id/reset-password` | Merchant | Issue a new random password |
| `GET` | `/api/employees/locations` | Merchant | Get latest location of every active employee |
| `GET` | `/api/inventory` | Both | List products |
| `GET` | `/api/inventory/:id` | Both | Get a single product |
| `POST` | `/api/inventory` | Merchant | Add a new product |
| `PUT` | `/api/inventory/:id` | Merchant | Update product details/stock |
| `DELETE` | `/api/inventory/:id` | Merchant | Delete product — order history is preserved via the line-item snapshots |
| `POST` | `/api/orders` | Employee | Place a new order (atomic — deducts stock) |
| `GET` | `/api/orders` | Merchant | View all orders |
| `GET` | `/api/orders/stats` | Merchant | Order counts for the dashboard cards |
| `GET` | `/api/orders/my-orders` | Employee | View own orders |
| `GET` | `/api/orders/:id` | Both | Get single order details |
| `PUT` | `/api/orders/:id` | Merchant | Edit order (only if pending/confirmed) |
| `PATCH` | `/api/orders/:id/status` | Merchant | Update order status (whitelisted transitions; cancelling restocks) |
| `DELETE` | `/api/orders/:id` | Merchant | Delete order (only if delivered/cancelled) |
| `GET` | `/api/orders/my-stats` | Employee | Get order counts & value (today, week, month) |
| `POST` | `/api/locations` | Employee | Report current GPS location |
| `POST` | `/api/locations/batch` | Employee | Report multiple locations at once (offline queue) |
| `GET` | `/api/locations/:employeeId` | Both | Get location history for an employee |
| `GET` | `/api/locations/recent` | Merchant | Get recent location pings for the log overlay |
| `GET` | `/api/health` | Anyone | Health check (returns DB connection status) |

---

## 🌐 The Merchant Website (Next.js)

### Page Structure & Flow

```
User visits http://localhost:3000
              │
              ▼
         index.js
    (checks for login cookie)
              │
         ┌────┴────┐
         ▼         ▼
      /login    /dashboard
         │
    ┌────┴────┐
    ▼         ▼
 Register   Sign In
         │
         ▼
    /dashboard ──────────────────────────────────┐
    ├── Stats cards (active salesmen, orders,    │
    │    inventory count, system status)         │
    ├── Live map with salesman markers           │
    ├── Location ping log (clickable entries)    │
    │                                            │
    ├── /employees ────────────────────────────┐ │
    │   ├── List all employees                 │ │
    │   ├── Add new employee (generates code)  │ │
    │   ├── Edit employee details              │ │
    │   └── Activate/suspend                   │ │
    │                                          │ │
    ├── /inventory ───────────────────────────┐ │ │
    │   ├── List all products                 │ │ │
    │   ├── Add new product                   │ │ │
    │   ├── Edit product details/stock        │ │ │
    │   └── Delete (with double confirmation) │ │ │
    │                                          │ │
    └── /orders ─────────────────────────────┐ │ │
        ├── List all orders                  │ │ │
        ├── View order details               │ │ │
        ├── Edit order (before shipped)      │ │ │
        ├── Update status (→confirmed →      │ │ │
        │   →shipped →delivered)             │ │ │
        └── Delete (delivered/cancelled only)│ │ │
                                             │ │ │
    Sidebar Navigation ◄─────────────────────┘─┘─┘
```

### Key Components

| Component | File | What It Renders |
|-----------|------|-----------------|
| **Layout** | `components/Layout.js` | Sidebar navigation + header with logout |
| **MapView** | `components/MapView.js` | Mapbox map with markers for each active salesman |
| **EmployeeCard** | `components/EmployeeCard.js` | Employee card with edit button |
| **InventoryTable** | `components/InventoryTable.js` | Table of products with stock levels |
| **LocationLogOverlay** | `components/LocationLogOverlay.js` | Collapsible log of real-time location pings |

### How the Website Gets Real-Time Updates

1. The website opens a **Socket.io connection** to the backend
2. It joins a room named `merchant-{merchantId}`
3. When any salesman reports a location, the backend emits a `locationUpdate` event to that room
4. The website receives it and:
   - Updates the map marker position
   - Adds an entry to the location log overlay
   - Increments the active salesman count if it's a new salesman

---

## 📱 The Android App (React Native / Expo)

### Screen Flow

```
┌─────────────────┐
│   Login Screen   │
│  (Phone + Pass)  │
└────────┬────────┘
         │
         ▼
┌──────────────────────────────────────────────────┐
│                  MAIN TABS                        │
│                                                    │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────┐ │
│  │  HOME    │ │INVENTORY │ │NEW ORDER │ │  MY  │ │
│  │          │ │          │ │          │ │ORDERS│ │
│  │ • Map    │ │ • Search │ │ • Client │ │      │ │
│  │ • Start/ │ │   items  │ │   details│ │• List│ │
│  │   Stop   │ │ • Browse │ │ • Add    │ │  all │ │
│  │ • Timer  │ │   stock  │ │   items  │ │  my  │ │
│  │ • Orders │ │          │ │ • Total  │ │orders│ │
│  │   summary│ │          │ │   calc   │ │      │ │
│  │ • Perf.  │ │          │ │ • Confirm │ │      │ │
│  │ • Logout │ │          │ │ • Summary│ │      │ │
│  └──────────┘ └──────────┘ └──────────┘ └──────┘ │
└──────────────────────────────────────────────────┘
```

### Key Features Explained

#### Background Location Tracking
- When the salesman presses **Start**, the app uses `expo-task-manager` to register a **background location task**
- The phone's GPS keeps running even if the app is minimized or the screen is off
- Every **5 minutes**, the current GPS coordinates are sent to the backend
- If there's no internet, locations are **queued locally** and sent when connectivity returns

#### The Active Timer
- Tracks total time for the **current day only** (resets at midnight)
- When the salesman presses **Start**, the current timestamp is saved
- When they press **Stop**, the elapsed seconds are added to a cumulative total stored in AsyncStorage
- The display caps at 24 hours (86,400 seconds)
- Past week totals are also tracked (stored per-day) and shown below the active timer

#### Offline Support
- Location pings are queued in AsyncStorage when the device is offline
- When connectivity returns, the entire queue is flushed in one `POST /api/locations/batch` call
- The salesman can continue placing orders and browsing inventory as long as they have cached data

---

## 🐳 Docker & Deployment

### Local Development (One Command)

```bash
cd salesman-tracker-project
docker compose up -d
```

This starts **3 containers**:

| Container | Image | Port | What it does |
|-----------|-------|------|-------------|
| `salesman-tracker-db-dev` | `postgres:16-alpine` | 5432 | PostgreSQL database |
| `salesman-tracker-backend-dev` | Built from `backend-server/Dockerfile` (dev target) | 5000 | Node.js API server with hot-reload |
| `salesman-tracker-frontend-dev` | Built from `merchant-website/Dockerfile` (dev target) | 3000 | Next.js website with hot-reload |

The `-dev` suffix (and the `pgdata-dev` volume) keeps this stack separate from a
production one started with
`docker compose -p salesman-prod -f docker-compose.prod.yml up -d`. Both used to
share container names *and* the `pgdata` volume, so running prod after dev
silently reused the dev database.

**Key Docker features:**
- **Volume mounts** — Source code is mounted into containers, so changes are reflected instantly (hot-reload)
- **Health checks** — The backend waits for PostgreSQL to be healthy before starting
- **Database retry** — The backend retries connecting to the database with exponential backoff (up to 10 retries)
- **Isolated node_modules** — `node_modules` inside each container is kept separate from the host

### Production Deployment

Two options exist for production:

**Option 1: Railway (All-in-One)**
- Push code to GitHub
- Connect Railway to the repo
- Railway automatically builds and deploys the backend
- Built-in PostgreSQL addon
- Auto-generates a public URL (e.g., `https://salesman-tracker-backend.up.railway.app`)

**Option 2: Railway (Backend) + Vercel (Frontend)**
- Backend on Railway (same as Option 1)
- Frontend on Vercel for faster global CDN delivery
- Set `NEXT_PUBLIC_API_URL` to the Railway backend URL

**Production hardening already applied:**
- CORS restricted to specific domains in production
- Health endpoint with database connectivity check
- Structured logging (`combined` format instead of `dev`)
- Loopback-only port binding in Docker
- Environment variable validation on startup

---

## 🔄 How Data Flows Through the System

### Flow 1: Merchant Creates Products

```
Merchant types product details
  in /inventory page
         │
         ▼
Website sends POST /api/inventory
  { productName, category, quantityAvailable, price }
         │
         ▼
Backend validates → inserts into inventory table
         │
         ▼
Returns the created product → website shows it in the table
```

### Flow 2: Salesman Starts Tracking & Submits Location

```
Salesman opens app → presses "Start" button
         │
         ▼
App registers background location task
Starts collecting GPS every 30 seconds
         │
         ▼
[Every 5 min] App sends POST /api/locations
  { latitude: 28.6123, longitude: 77.2345 }
         │
         ▼
Backend saves to location_logs table
Backend emits 'locationUpdate' via Socket.io
  to the merchant's room
         │
         ├────────────────────────────────────────┐
         ▼                                        ▼
  Merchant sees the dot moving              Ping appears in the
  on the live map                           location log overlay
```

### Flow 3: Salesman Places an Order

```
Salesman taps "New Order" tab
         │
         ▼
Enters client name, phone, address
Searches and adds products with quantities
         │
         ▼
Sees dynamic total (items count + ₹ amount)
Taps "Place Order"
         │
         ▼
App sends POST /api/orders
  { clientName, clientContact, clientAddress,
    items: [{ productId, quantity }, ...] }
         │
         ▼
Backend:
  1. Opens a database TRANSACTION
  2. Checks stock for every item
  3. Deducts quantity_available from inventory
  4. Creates the order record
  5. Creates order_item records
  6. COMMIT (save everything)
  7. If any step fails: ROLLBACK (nothing saved)
         │
         ▼
Returns complete order receipt with itemised bill
         │
         ▼
App shows full summary:
  Client Name, Phone, Order ID, Date & Time
  + Itemised Bill (product × qty × price)
```

### Flow 4: Merchant Manages Orders

```
Merchant opens /orders page
         │
         ▼
Website fetches GET /api/orders
Shows all orders with status
         │
         ├── While pending/confirmed ──── Merchant can EDIT
         │   (change client details, items)
         │
         ├── While pending → shipped ──── Merchant updates status
         │   (pending → confirmed → shipped → delivered)
         │
         └── After delivered/cancelled ── Merchant can DELETE
             (removes order from history)
```

### Flow 5: Real-Time Dashboard Updates

```
Timer ticks every 60 seconds
         │
         ▼
Website fetches updated stats (orders, inventory count)
(Does NOT override the active salesman count)
         │
         ▼
Every 2 minutes (as fallback):
Website fetches latest locations
(If Socket.io is disconnected, this ensures the map still updates)
         │
         ▼
When a new salesman starts tracking for the first time:
Socket.io event → website increments activeSalesmen count
```

---

## 🔐 Authentication & Security

### Two clients, two ways of holding a credential

The API always authenticates the same way — a bearer token in the
`Authorization` header. What differs is who puts it there, and that difference
is deliberate.

```
ANDROID APP                          MERCHANT WEBSITE
───────────                          ────────────────
token in expo-secure-store           token in an HttpOnly cookie
(Android Keystore)                   set by the Next server

app adds the header itself           page JS cannot read the token at all
                                     │
                                     ▼
                                 browser calls /api/backend/*
                                 (same origin, cookie sent automatically)
                                     │
                                     ▼
                                 Next server adds the header
                                     │
        ─────────────────────────────┴─────────────
                          ▼
                    Express API
```

**Why the website is different.** It used to store the token with `js-cookie`,
which meant page JavaScript could read it back — so any XSS on the dashboard
was not a nuisance but a complete account takeover, good for seven days from
anywhere. With the token in an HttpOnly cookie, an XSS can still act as the
merchant *while the page is open*, but it cannot lift a credential and use it
later, unattended, from somewhere else. That is the difference worth having.

This only works because the browser talks to the site's own origin. A cookie
for `localhost:3000` is not sent to `localhost:5000`, and making it cross-site
would require `SameSite=None`, which is weaker than what it replaces.

Two cookies are set. `merchant_session` is HttpOnly and carries the token.
`merchant_signed_in` is deliberately readable, carries one bit — "someone is
signed in" — and lets pages decide whether to render or redirect. Forging it
gets a dashboard that 401s on its first request.

### How login works

```
                        ┌──────────────────┐
                        │   DATABASE       │
                        │  (bcrypt hash)   │
                        └────────┬─────────┘
                                 │
  Credentials  ──►  Account in backoff?  ──►  429, before bcrypt runs
                                 │
                                 ▼
                    bcrypt.compare()  ──► fail: record the attempt, 401
                                 │
                                 ▼
                    JWT signed with { id, role, tokenVersion }
```

The throttle check runs *before* the password comparison. Nothing is learned
from another guess while an account is in backoff, and a flood costs no bcrypt
work.

### Token revocation

Every account carries a `token_version`, stamped into its JWTs and compared
against the row on every request. Bumping it invalidates every token issued
before that moment.

This is close to free: `authMiddleware` already loads the account row to check
it exists and is active, so revocation is one extra integer comparison on a row
it was fetching anyway.

| Event | Bumps the version? |
|---|---|
| Merchant changes their password | Yes — and a replacement token comes back so they are not signed out of the tab they did it in |
| Salesman changes their password | Yes, same treatment |
| Merchant resets a salesman's password | Yes — the point is to sign out the phone that was lost |
| Salesman suspended | Yes — so reactivating later does not revive tokens from before |
| Salesman reactivated | No — nothing to invalidate, and it would sign out someone just restored |

A revoked token gets `401` with `code: "TOKEN_REVOKED"`, deliberately the same
shape as expiry: from the client's side it is the same event.

### Socket tokens

A Socket.io handshake needs its credential in JavaScript, which is exactly what
the HttpOnly cookie prevents. So the page asks `POST /api/auth/socket-token`
for a substitute: valid for 60 seconds, carrying `scope: "socket"`.

Both halves are enforced, because either one missing makes the other
pointless — `authMiddleware` refuses a scoped token on any HTTP route
(`TOKEN_WRONG_SCOPE`), and the handshake refuses anything *without* the scope,
so an ordinary access token cannot open a socket either.

### Password policy

Twelve characters minimum, and new passwords are checked against Have I Been
Pwned's corpus using their k-anonymity range API: the password is SHA-1'd
locally, only the first five hex characters are sent, and the response is
padded, so the service cannot tell which of ~800 returned hashes was asked
about.

There is deliberately **no complexity rule**. NIST 800-63B dropped mandatory
symbols and mixed case years ago because they push people toward predictable
substitutions for almost no gain. The breach check is what replaced them, and
it catches what a rule cannot — "correct horse battery staple" is rejected at
391 appearances.

The check fails open. Refusing password changes during someone else's outage is
the worse failure, since a change is often the response to an incident.

### Generated credentials

A salesman never chooses their first password: the merchant creates the account
and the server generates one. It is 14 characters drawn with `crypto.randomInt`
from a 58-symbol alphabet — 82 bits of entropy, a keyspace of 4.9 × 10²⁴.

Could two salesmen be given the same password? In principle yes; in practice
no. With a thousand salesmen the probability that any two collide is roughly
1 in 10¹⁹, and `crypto.randomInt` is both cryptographically seeded and
rejection-sampled, so the distribution is not skewed the way `% alphabet.length`
would be.

It is deliberately *not* enforced with a uniqueness check. bcrypt salts every
hash, so there is no way to compare a candidate against stored passwords
without bcrypt-comparing it against every employee row — unbounded work on
every create, to prevent an event with probability around 1e-23. Tests pin the
length, the alphabet and the source instead, so the property that makes the
check unnecessary cannot be weakened without a failure.

Employee codes are the same idea with a smaller budget: 6 symbols from a
32-character alphabet, about 1.07 billion values. Collisions there are rare but
real, so the insert retries with a fresh code up to five times.

### Login throttling

Per-account, on top of per-identity rate limiting. Five attempts are free, then
the wait doubles from 30 seconds to a 15-minute ceiling and expires on its own.

Deliberately a *soft* backoff rather than a lock. This system has no support
desk, so "locked until an administrator intervenes" would hand anyone who knows
a merchant's email address a way to shut their business out permanently. The
correct password is refused during the wait too — otherwise whoever is guessing
simply walks through it.

### Rate limiting

The general limiter buckets a signed-in caller by **verified identity**, not by
address. With the app pinging every 30 seconds, a shop where several salesmen
share one Wi-Fi — or any carrier NAT — pooled all of that into a single bucket
and let one salesman lock out the rest.

The token is verified rather than merely decoded: an unverified id would be
attacker-chosen, so a fresh one per request would sidestep the limit entirely.
An invalid or expired token falls back to the address, so this can never buy a
*larger* budget than an anonymous caller has.

Login stays address-keyed, where credential guessing belongs.

### Storefront images

Photos are served through the API, never straight from disk or a bucket, so one
gate governs them. Each URL carries an HMAC over its path plus an expiry, and
the signature is checked before a single byte is read.

An unguessable filename alone made every URL permanent: one leaked link — a
forwarded mail, a synced browser history — worked forever, for anyone, with no
way to withdraw it. A signed URL is a lease instead. The signature binds the
path, so one valid link is not a key to every upload.

Responses carry `nosniff`, `X-Robots-Tag: noindex`, `Referrer-Policy:
no-referrer` and `Cache-Control: private`.

### Browser hardening

The merchant site sends a Content Security Policy, `X-Frame-Options: DENY`,
`nosniff`, `Referrer-Policy`, `Permissions-Policy` and HSTS, and drops the
framework version banner.

`unsafe-inline` in `script-src` is unavoidable — the pages router inlines
`__NEXT_DATA__` on every page, and nonces need middleware to generate per
request. `unsafe-eval` is allowed **in development only**, where webpack
evaluates modules as strings; the production build does without it.

### Environment validation

In production the backend refuses to start with a missing `JWT_SECRET`, one
shorter than 32 characters, or one of the example values shipped in this
repository.

That check used to be dead code. `JWT_SECRET` carries a development fallback,
so `env.JWT_SECRET` was never falsy and `if (!env[key])` could not fire — a
production deploy that forgot to set it started anyway and signed every token
with a value published in this repo. It now tests `process.env` directly.

### Request limits

| Limit | Value | Why |
|---|---|---|
| JSON body | 256 KB | The largest real body is a 200-line order at ~12 KB |
| Order lines | 200 | Each line is a round trip inside one open transaction |
| Line quantity | 100,000 | The column is an `INT`; past it Postgres overflowed into a 500 |
| Bundle components | 100 | A bundle is a kit, not a catalogue |
| Uploaded image | 5 MB, JPEG | Verified by magic bytes, not the declared content type |

Oversized bodies return `413` and malformed JSON returns `400`, rather than
both surfacing as an opaque `500`.

### Search terms

Search box contents reach the database as bound parameters, so this is not
about injection — it is about meaning. `%` and `_` are LIKE wildcards, so
searching a catalogue for "50%" matched every row and "SLM_1234" quietly
matched "SLM-1234". Terms are escaped so they match literally.

### Audit trail

Destructive and security-relevant merchant actions — deleting a product,
archiving a client, suspending a salesman, resetting a password — write to
`audit_log` inside the same transaction as the action, so the log cannot claim
something the database rolled back. Entries record actor, action, entity and
time, and never a credential.

The write never throws: losing a log line is bad, refusing to delete a product
because the log is unavailable is worse.

### Security layers, in short

1. **Password hashing** — bcrypt with a per-password salt
2. **Password policy** — 12 characters, breach-checked
3. **JWT tokens** — signed, versioned, and revocable
4. **Login throttling** — per-account backoff plus per-identity rate limiting
5. **Input validation** — express-validator on every body, with explicit ceilings
6. **Tenant scoping** — every query carries `merchant_id`; tests assert the SQL, not just the status code
7. **Helmet + CSP** — on the API and the dashboard
8. **CORS** — production denies all origins unless `CORS_ORIGIN` is set
9. **Expiring image URLs** — signed, path-bound, 24 hours
10. **Time restrictions** — enforced server-side in the merchant's timezone
11. **Transport** — release builds of the app refuse a non-HTTPS API
12. **Secret scanning** — gitleaks blocks CI on a hit

---

## 🧪 Testing

**674 automated tests** — 374 backend, 154 merchant website, 146 Android app.

### Backend
- Full HTTP coverage with **supertest**, without binding a port
- The database layer is **mocked**, so no PostgreSQL is needed
- The cross-tenant suite asserts on the **generated SQL**, not just the status code — returning `{rows: []}` from a mock and getting a 404 would look identical whether or not the query was scoped
- Outbound network is blocked in `jest.setup.js`, so the breach check never calls a third party during a run

### Merchant website
- Component and page tests with **React Testing Library**
- Includes the auth flow: sign-in goes through the site's own route, and the page never writes a token cookie itself

### Android app
- **jest-expo**, with a real in-memory SecureStore installed in `jest.setup.js` — the shipped mock accepts writes and returns `undefined` on read, which would let the suite pass while testing only the fallback path

### What mocked tests cannot tell you

A `CASE` expression reusing one bind parameter two ways passed all 374 backend
tests and failed immediately against Postgres with *"inconsistent types deduced
for parameter $1"*. A mock does not type-check SQL. Anything touching real
queries is worth confirming against the running stack.

```bash
cd backend-server     && npm test
cd merchant-website   && npm test
cd salesman-android-app && npm test
```

---

## 🚀 Quick Start

```bash
# 1. Start everything (PostgreSQL + Backend + Frontend)
cd salesman-tracker-project
docker compose up -d

# 2. Open the merchant website
#    → http://localhost:3000
#    Register a merchant account → start using it!

# 3. Start the Android app (separate terminal)
cd salesman-android-app
npx expo start
# Press 'a' to launch emulator
# Login using the employee credentials from the website
```

---

## 📖 See Also

- [API Documentation](api-documentation.md) — Detailed API reference
- [Database Schema](er-diagram.md) — Entity relationship diagram
- [Setup Instructions](setup-instructions.md) — Step-by-step setup guide
- [Testing Guide](testing-guide.md) — How to run all tests
- [README](../README.md) — Project overview
