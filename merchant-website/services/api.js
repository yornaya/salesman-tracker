import axios from 'axios';
import Cookies from 'js-cookie';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api';

const api = axios.create({
  baseURL: API_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Attach token to every request
api.interceptors.request.use((config) => {
  const token = Cookies.get('merchant_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Handle 401 errors globally
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      // Clear the profile cookie too — leaving merchant_data behind meant the
      // next page load read a stale merchant record.
      Cookies.remove('merchant_token');
      Cookies.remove('merchant_data');
      if (typeof window !== 'undefined') {
        window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  }
);

// ─── Auth ──────────────────────────────────────────────────────────────
export const authAPI = {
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
