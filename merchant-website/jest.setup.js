// Polyfill TextDecoder/TextEncoder for mapbox-gl (needs them even when mocked)
const { TextDecoder, TextEncoder } = require('util');
global.TextDecoder = TextDecoder;
global.TextEncoder = TextEncoder;

// Mock next/router so test files can call useRouter.mockReturnValue(...)
const mockRouter = {
  useRouter: jest.fn(() => ({
    pathname: '/',
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
    query: {},
  })),
};
jest.mock('next/router', () => mockRouter);

// Mock js-cookie
const mockCookies = {
  get: jest.fn(() => null),
  set: jest.fn(),
  remove: jest.fn(),
};
jest.mock('js-cookie', () => mockCookies);

// Mock react-hot-toast
jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: { success: jest.fn(), error: jest.fn() },
  success: jest.fn(),
  error: jest.fn(),
  Toaster: () => null,
}));

// Mock mapbox-gl (needs DOM/WebGL which jsdom doesn't support)
jest.mock('mapbox-gl', () => ({
  accessToken: '',
  Map: jest.fn(() => ({
    addControl: jest.fn(),
    remove: jest.fn(),
    fitBounds: jest.fn(),
    on: jest.fn(),
    off: jest.fn(),
  })),
  NavigationControl: jest.fn(),
  Popup: jest.fn(() => ({
    setHTML: jest.fn().mockReturnThis(),
    setDOMContent: jest.fn().mockReturnThis(),
    remove: jest.fn(),
  })),
  Marker: jest.fn(() => ({
    setLngLat: jest.fn().mockReturnThis(),
    setPopup: jest.fn().mockReturnThis(),
    addTo: jest.fn().mockReturnThis(),
    remove: jest.fn(),
  })),
  LngLat: jest.fn(),
  LngLatBounds: jest.fn(() => ({
    extend: jest.fn(),
  })),
}));

// Mock the API service.
// Keep this in sync with services/api.js — a missing key here is `undefined` at
// call time, and components that swallow fetch errors hide the failure. Every
// exported method must appear.
jest.mock('./services/api', () => ({
  authAPI: {
    signIn: jest.fn(),
    signOut: jest.fn(),
    socketTicket: jest.fn(),
    register: jest.fn(),
    login: jest.fn(),
    changePassword: jest.fn(),
  },
  employeeAPI: {
    list: jest.fn(),
    create: jest.fn(),
    getById: jest.fn(),
    update: jest.fn(),
    updateStatus: jest.fn(),
    resetPassword: jest.fn(),
    remove: jest.fn(),
    getLocations: jest.fn(),
  },
  inventoryAPI: {
    list: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
  },
  serviceAPI: {
    list: jest.fn(),
    getById: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    setStatus: jest.fn(),
    remove: jest.fn(),
  },
  bundleAPI: {
    list: jest.fn(),
    getById: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    setStatus: jest.fn(),
    remove: jest.fn(),
  },
  catalogAPI: {
    list: jest.fn(),
  },
  clientAPI: {
    list: jest.fn(),
    getById: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    setStatus: jest.fn(),
    remove: jest.fn(),
  },
  locationAPI: {
    getRecentPings: jest.fn(),
    getPingSummary: jest.fn(),
    getGeofenceEvents: jest.fn(),
  },
  orderAPI: {
    list: jest.fn(),
    stats: jest.fn(),
    getById: jest.fn(),
    updateStatus: jest.fn(),
    updateOrder: jest.fn(),
    deleteOrder: jest.fn(),
  },
}));
