# Salesman Android App

React Native (Expo) application for salesmen — location tracking, catalogue
browsing and order placement.

## Features

- 🔐 **Login** via phone number + password — the number identifies one salesman
  platform-wide, so nothing else is asked for. The employee code is an
  identifier shown on the profile, not a credential
- 📦 **Catalogue** — products, services and bundles, grouped by category
- 🛒 **Order placement** — atomically reduces stock, optional remarks
- 📋 **Order history**
- 📍 **Background location tracking** — every 30 seconds, with an offline queue
- 🧭 **Working-area alerts** — a pinned notification and an on-screen warning when outside the geofence
- ⏱️ **On-duty timer** — today and the past week
- 🗺️ **Live map** of your own position

## Tech Stack

- **Framework:** React Native 0.81 via Expo SDK 54
- **Maps:** react-native-maps
- **Navigation:** React Navigation (stack + bottom tabs)
- **HTTP:** Axios
- **Location:** expo-location + expo-task-manager
- **Auth:** JWT in `expo-secure-store` (Android Keystore)

## Getting Started

### Prerequisites

- Node.js >= 20
- Android emulator or a physical device with Expo Go

### Installation

```bash
cd salesman-android-app
npm install
npm start        # then press 'a' for Android
```

### Configuration

The app reads `EXPO_PUBLIC_API_URL`. Do **not** edit `src/services/api.js` —
Expo only inlines variables prefixed `EXPO_PUBLIC_`.

**Local development** — copy `.env.example` to `.env` and set:

- Android emulator: `EXPO_PUBLIC_API_URL=http://10.0.2.2:5000/api`
- Physical device: your machine's LAN IP, e.g. `http://192.168.x.x:5000/api`

**Release builds** — EAS does not read `.env`. Set the value per profile in the
`env` block of `eas.json`.

## Transport security

A release build **refuses to start** if `EXPO_PUBLIC_API_URL` is not `https://`.
Every request carries a seven-day bearer token, and salesmen work off café and
customer Wi-Fi, so cleartext is not an acceptable default. The fallback URL is
deliberately plain HTTP because the emulator loopback has to be — which is
exactly the hazard: without the check, a release with the variable unset would
quietly fall back to it and leak tokens with no visible symptom.

Underneath that, `app.config.js` turns off Android's `usesCleartextTraffic`
whenever the build points at `https`, so the platform blocks a plain-HTTP
connection even if some future code path bypasses the check. It keys off the
URL rather than a profile name, so a new build profile cannot opt out by
accident.

`app.config.js` wraps `app.json` rather than replacing it — everything static
still lives there.

## Credential storage

The auth token is held in `expo-secure-store`, backed by the Android Keystore.
The employee profile stays in AsyncStorage: it is a name and a code the
salesman can read off their own login screen, and keeping the protected value
small leaves SecureStore's 2048-byte cap out of the question.

A token found in the old AsyncStorage location is migrated on first read, so
upgrading does not sign everyone out. Anything reading the token must go
through `services/authService` — a second copy of that knowledge would silently
strip the `Authorization` header from every request, and there is a test that
fails if one reappears.

## Background Tracking

The app uses `expo-task-manager` for background location. On Android a
foreground service notification keeps the OS from killing the process.

Locations are reported every 30 seconds. If the device has no connectivity the
ping is queued, up to 500 entries, oldest evicted first. The queue drains fully
— in 200-entry batches, the server's cap — as soon as a report succeeds again,
as well as on app start and when tracking is toggled on.

A `401`/`403` is *not* treated as being offline: an expired token or a
suspended account stops background tracking rather than queueing pings that can
never be accepted.

## On-duty time

`src/utils/trackingTime.js` owns the timer, and keeps one rule: **a day's total
only counts time that fell inside that day.** A session crossing midnight is
split — the part before is credited to the day it happened on, and the running
session is re-anchored to midnight so today starts at zero.

This used to be copied into four files, none of them handling the day boundary,
which pinned the display at exactly 24:00:00 for anyone who left a shift
running overnight. The module also discards, once, any stored total sitting
exactly on the 24-hour cap, since those can only have come from that bug.

## Tests

```bash
npm test        # 146 tests
```

Covers the offline queue, credential storage and its migration, the release
transport checks, on-duty time accounting across day boundaries, catalogue
rendering, geofence warnings and the logout path.
