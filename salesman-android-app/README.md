# Salesman Android App

React Native (Expo) application for salesmen — location tracking and inventory ordering.

## Features

- 🔐 **Employee Login** via phone number + password
- 🔑 **Employee Code Lookup** — retrieve your code by phone number
- 📦 **Inventory Browsing** — view available products
- 🛒 **Order Placement** — place orders that atomically reduce stock
- 📋 **Order History** — view past orders
- 📍 **Background Location Tracking** — reports every 2 minutes
- 🗺️ **Live Map** — see your current location
- 📡 **Offline Queue** — locations queued when offline, sent when online

## Tech Stack

- **Framework:** React Native via Expo
- **Maps:** react-native-maps
- **Navigation:** React Navigation (stack + bottom tabs)
- **HTTP:** Axios
- **Location:** expo-location + expo-task-manager
- **Auth:** JWT stored in AsyncStorage

## Getting Started

### Prerequisites

- Node.js >= 18
- Expo CLI: `npm install -g expo-cli`
- Android emulator or physical device
- Expo Go app (for testing)

### Installation

```bash
cd salesman-android-app
npm install
```

### Configuration

The app reads `EXPO_PUBLIC_API_URL`. Do **not** edit `src/services/api.js` —
Expo only inlines variables prefixed `EXPO_PUBLIC_`.

**Local development** — copy `.env.example` to `.env` and set:

- Android emulator: `EXPO_PUBLIC_API_URL=http://10.0.2.2:5000/api`
- Physical device: your machine's LAN IP, e.g. `http://192.168.x.x:5000/api`

**Release builds** — EAS does not read `.env`. Set the value per profile in the
`env` block of `eas.json`; both `preview` and `production` must point at your
real HTTPS backend, or the build ships hardcoded to the emulator loopback.

### Run

```bash
npm start
# Then press 'a' for Android
```

## Project Structure

```
src/
├── screens/          — Login, EmployeeCode, Map (Home), Inventory, Order, MyOrders, Profile
├── context/          — Theme provider
├── services/         — API client, auth service, location permissions
├── location/         — Background location tracker
├── navigation/       — Stack + Tab navigators
└── App.js            — Entry point
```

## Background Tracking

The app uses `expo-task-manager` for background location tasks. On Android, a
foreground service notification is shown to keep the OS from killing the process.

Locations are reported every 2 minutes (and no more often than every 50 metres of
movement — see `startBackgroundTracking`).

**Offline handling:** if the device has no connectivity the ping is queued, up to
500 entries, oldest evicted first. The queue drains fully — in 200-entry batches,
which is the server's cap — as soon as a report succeeds again, as well as on app
start and when tracking is toggled on.

A `401`/`403` is *not* treated as being offline: an expired token or a suspended
account stops background tracking rather than queueing pings that can never be
accepted.

## Tests

```bash
npm test
```

Covers the offline queue: what gets queued, batch draining, partial-failure
recovery, and the size cap.
