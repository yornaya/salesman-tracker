import axios from 'axios';
import Cookies from 'js-cookie';
import { FLAG_COOKIE } from '../lib/sessionFlag';

/**
 * Same-origin, not the API directly.
 *
 * /api/backend/* is this app's own proxy: it reads the HttpOnly session cookie
 * on the server and adds the Authorization header there. Nothing here attaches
 * a token, because nothing here can read one — which is the point. An XSS on
 * the dashboard can still call the API as the merchant, but it cannot lift a
 * seven-day credential and use it elsewhere, later.
 *
 * The browser sends the cookie automatically because the request is
 * same-origin, so there is no interceptor to keep in step with it.
 */
const api = axios.create({
  baseURL: '/api/backend',
  headers: {
    'Content-Type': 'application/json',
  },
});

// Handle 401 errors globally
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      // The session cookie is HttpOnly, so only the server can clear it. The
      // readable ones go here; the logout route deals with the real one.
      Cookies.remove('merchant_data');
      Cookies.remove(FLAG_COOKIE);
      if (typeof window !== 'undefined') {
        // Not awaited: the redirect below is what matters, and a failed
        // sign-out must not strand the user on a dead page.
        fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
        window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  }
);

// ─── Auth ──────────────────────────────────────────────────────────────
export const authAPI = {
  /**
   * Sign in or register.
   *
   * Posts to this app's own route rather than through the proxy: that route
   * has no session yet, and it is the thing that creates one. Pass
   * `register: true` to take the registration path, which also signs in.
   */
  signIn: (data) => axios.post('/api/auth/login', data),

  /** Sign out. Only the server can clear an HttpOnly cookie. */
  signOut: () => axios.post('/api/auth/logout'),

  /** A one-minute token for the Socket.io handshake. */
  socketTicket: () => axios.post('/api/auth/socket-ticket'),

  register: (data) => api.post('/auth/merchant/register', data),
  login: (data) => api.post('/auth/merchant/login', data),
  changePassword: (data) => api.patch('/auth/merchant/password', data),
};

// ─── Employees ─────────────────────────────────────────────────────────
export const employeeAPI = {
  list: (params) => api.get('/employees', { params }),
  create: (data) => api.post('/employees', data),
  getById: (id) => api.get(`/employees/${id}`),
  update: (id, data) => api.put(`/employees/${id}`, data),
  updateStatus: (id, status) => api.patch(`/employees/${id}/status`, { status }),
  resetPassword: (id) => api.post(`/employees/${id}/reset-password`),
  remove: (id) => api.delete(`/employees/${id}`),
  getLocations: () => api.get('/employees/locations'),
};

// ─── Inventory ─────────────────────────────────────────────────────────
export const inventoryAPI = {
  list: (params) => api.get('/inventory', { params }),
  create: (data) => api.post('/inventory', data),
  update: (id, data) => api.put(`/inventory/${id}`, data),
  remove: (id) => api.delete(`/inventory/${id}`),
};

// ─── Services ──────────────────────────────────────────────────────────
// The labour half of the catalogue: priced, but with no stock to run out.
export const serviceAPI = {
  list: (params) => api.get('/services', { params }),
  getById: (id) => api.get(`/services/${id}`),
  create: (data) => api.post('/services', data),
  update: (id, data) => api.put(`/services/${id}`, data),
  setStatus: (id, isActive) => api.patch(`/services/${id}/status`, { isActive }),
  remove: (id) => api.delete(`/services/${id}`),
};

// ─── Bundles ───────────────────────────────────────────────────────────
// `components` is sent whole on update — omitting it leaves the contents
// alone, sending it replaces them.
export const bundleAPI = {
  list: (params) => api.get('/bundles', { params }),
  getById: (id) => api.get(`/bundles/${id}`),
  create: (data) => api.post('/bundles', data),
  update: (id, data) => api.put(`/bundles/${id}`, data),
  setStatus: (id, isActive) => api.patch(`/bundles/${id}/status`, { isActive }),
  remove: (id) => api.delete(`/bundles/${id}`),
};

// ─── Catalogue ─────────────────────────────────────────────────────────
// Products, services and bundles in one list, already priced.
export const catalogAPI = {
  list: (params) => api.get('/catalog', { params }),
};

// ─── Clients ───────────────────────────────────────────────────────────
// Create/update send multipart/form-data because of the storefront photo.
// The Content-Type header is deliberately left unset so the browser adds the
// multipart boundary itself.
export const clientAPI = {
  list: (params) => api.get('/clients', { params }),
  getById: (id) => api.get(`/clients/${id}`),
  create: (formData) => api.post('/clients', formData, { headers: { 'Content-Type': undefined } }),
  update: (id, formData) => api.put(`/clients/${id}`, formData, { headers: { 'Content-Type': undefined } }),
  setStatus: (id, isActive) => api.patch(`/clients/${id}/status`, { isActive }),
  remove: (id) => api.delete(`/clients/${id}`),
};

// ─── Locations ─────────────────────────────────────────────────────────
export const locationAPI = {
  getRecentPings: (params) => api.get('/locations/recent', { params }),
  getPingSummary: () => api.get('/locations/summary'),
  getGeofenceEvents: () => api.get('/locations/geofence-events'),
};

// ─── Orders ────────────────────────────────────────────────────────────
export const orderAPI = {
  list: (params) => api.get('/orders', { params }),
  stats: () => api.get('/orders/stats'),
  getById: (id) => api.get(`/orders/${id}`),
  updateStatus: (id, status) => api.patch(`/orders/${id}/status`, { status }),
  updateOrder: (id, data) => api.put(`/orders/${id}`, data),
  deleteOrder: (id) => api.delete(`/orders/${id}`),
};

export default api;
