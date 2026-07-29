import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';

// ─── Configure your backend URL here ──────────────────────────────────
// Uses environment variable or defaults to the emulator loopback for dev.
// Release builds get this from the per-profile `env` block in eas.json —
// EAS does NOT read a .env file.
const API_URL = process.env.EXPO_PUBLIC_API_URL || 'http://10.0.2.2:5000/api';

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

// Attach token from storage
api.interceptors.request.use(async (config) => {
  try {
    const token = await AsyncStorage.getItem('employee_token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
  } catch {}
  return config;
});

// Handle 401 and 403 globally (force logout on auth errors)
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    if (error.response?.status === 401 || error.response?.status === 403) {
      // Only the UI thread can meaningfully log the user out. In the headless
      // background task no callback is registered — clearing the token from
      // there left the app silently signed out with no explanation, so leave
      // storage alone and let the tracker stop itself instead.
      if (typeof global.logoutCallback === 'function') {
        await global.logoutCallback();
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
    api.patch('/locations/tracking', { isTracking }),
};

export default api;
