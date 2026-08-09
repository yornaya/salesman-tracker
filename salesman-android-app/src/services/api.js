import axios from 'axios';
import { getToken } from './authService';

// ─── Configure your backend URL here ──────────────────────────────────
// Uses environment variable or defaults to the emulator loopback for dev.
// Release builds get this from the per-profile `env` block in eas.json —
// EAS does NOT read a .env file.
const API_URL = process.env.EXPO_PUBLIC_API_URL || 'http://10.0.2.2:5000/api';

/**
 * Refuse to ship a release that talks to the API over plain HTTP.
 *
 * Every request carries a seven-day bearer token. Over cleartext that token is
 * readable by anything between the phone and the server — which, for salesmen
 * working off café and customer Wi-Fi, is not a hypothetical.
 *
 * The default above is deliberately plain HTTP, because the emulator loopback
 * has to be. That is exactly the risk: a release built with EXPO_PUBLIC_API_URL
 * unset, or set to an http:// address by mistake, would silently fall back to
 * it and leak tokens with no visible symptom. Failing at startup makes that
 * misconfiguration impossible to miss, and impossible to ship.
 *
 * __DEV__ is false in any release build regardless of the eas.json profile, so
 * this cannot be sidestepped by adding a new profile.
 */
if (!__DEV__ && !/^https:\/\//i.test(API_URL)) {
  throw new Error(
    `Refusing to start: EXPO_PUBLIC_API_URL must use https:// in a release build (got "${API_URL}"). ` +
    'Set it in the build profile\'s env block in eas.json.'
  );
}

const api = axios.create({
  baseURL: API_URL,
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json',
  },
});

/**
 * True when the request never got a response — no network, DNS failure, or a
 * timeout. Distinguishing this from a 4xx is what stops the background tracker
 * from queueing pings the server actively rejected.
 */
export function isNetworkError(error) {
  return !error?.response;
}

// Attach token from storage.
//
// Goes through authService rather than reading AsyncStorage directly: the
// token lives in SecureStore now, and a second copy of the storage details
// here would silently strip the Authorization header from every request the
// moment the two disagreed.
api.interceptors.request.use(async (config) => {
  try {
    const token = await getToken();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
  } catch {}
  return config;
});

// Guards against logging out twice over. Logout itself makes requests, and
// those requests can fail with the same 401 that started it.
let loggingOut = false;

// Handle 401 and 403 globally (force logout on auth errors)
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const status = error.response?.status;
    const isAuthError = status === 401 || status === 403;

    // Requests made *by* the logout path opt out: reporting "I have stopped
    // tracking" must never be able to trigger a logout that reports it again.
    const optedOut = error.config?.skipAuthLogout;

    if (isAuthError && !optedOut && !loggingOut) {
      // Only the UI thread can meaningfully log the user out. In the headless
      // background task no callback is registered — clearing the token from
      // there left the app silently signed out with no explanation, so leave
      // storage alone and let the tracker stop itself instead.
      if (typeof global.logoutCallback === 'function') {
        loggingOut = true;
        try {
          await global.logoutCallback();
        } catch (logoutErr) {
          // A failure while logging out must not replace the error the caller
          // is waiting on. This is how a rejected ExpoLocation call surfaced
          // as "Failed to load order stats".
          console.warn('Logout after an auth error failed:', logoutErr.message);
        } finally {
          loggingOut = false;
        }
      }
    }
    return Promise.reject(error);
  }
);

// ─── Auth ──────────────────────────────────────────────────────────────
export const authAPI = {
  // employeeCode is only needed when the same phone number is registered with
  // more than one merchant (the server answers 409 requiresEmployeeCode).
  login: (phoneNumber, password, employeeCode) =>
    api.post('/auth/employee/login', {
      phoneNumber,
      password,
      employeeCode: employeeCode || undefined,
    }),
  // POST and password-protected: the old GET /code/:phone leaked which numbers
  // had accounts, and the code now disambiguates login.
  getEmployeeCode: (phoneNumber, password) =>
    api.post('/auth/employee/code', { phoneNumber, password }),
  changePassword: (data) =>
    api.patch('/auth/employee/password', data),
  updateProfile: (data) =>
    api.put('/auth/employee/profile', data),
};

// ─── Inventory ─────────────────────────────────────────────────────────
export const inventoryAPI = {
  list: (params) => api.get('/inventory', { params }),
};

// ─── Catalogue ─────────────────────────────────────────────────────────
// Products, services and bundles in one already-priced list. One read rather
// than three the app would immediately have to merge.
export const catalogAPI = {
  list: (params) => api.get('/catalog', { params }),
};

// ─── Orders ────────────────────────────────────────────────────────────
export const orderAPI = {
  placeOrder: (data) => api.post('/orders', data),
  myOrders: (params) => api.get('/orders/my-orders', { params }),
  myStats: () => api.get('/orders/my-stats'),
  getById: (id) => api.get(`/orders/${encodeURIComponent(id)}`),
};

// ─── Clients ───────────────────────────────────────────────────────────
// Read-only from the app: salesmen order against the merchant's vetted list
// and cannot create or edit clients themselves.
export const clientAPI = {
  list: (params) => api.get('/clients', { params }),
};

// ─── Location ──────────────────────────────────────────────────────────
export const locationAPI = {
  report: (latitude, longitude) =>
    api.post('/locations', { latitude, longitude }),
  batchReport: (locations) =>
    api.post('/locations/batch', { locations }),
  // Tells the merchant dashboard whether this salesman is out tracking, so a
  // stopped or logged-out salesman drops off the map instead of leaving a pin.
  setTracking: (isTracking) =>
    api.patch('/locations/tracking', { isTracking }, { skipAuthLogout: true }),
};

export default api;
