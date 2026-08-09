/* eslint-env jest */

// expo-location and expo-task-manager are native modules — stub them so the
// pure-JS logic (queueing, auth handling, flush batching) can be tested.
jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3, High: 4 },
  hasStartedLocationUpdatesAsync: jest.fn().mockResolvedValue(false),
  startLocationUpdatesAsync: jest.fn().mockResolvedValue(undefined),
  stopLocationUpdatesAsync: jest.fn().mockResolvedValue(undefined),
  requestForegroundPermissionsAsync: jest.fn().mockResolvedValue({ granted: true, status: 'granted' }),
  requestBackgroundPermissionsAsync: jest.fn().mockResolvedValue({ granted: true, status: 'granted' }),
  getCurrentPositionAsync: jest.fn().mockResolvedValue({ coords: { latitude: 0, longitude: 0 } }),
}));

// Capture the task body so tests can invoke it the way the OS would.
global.__locationTaskHandlers = {};
jest.mock('expo-task-manager', () => ({
  defineTask: jest.fn((name, handler) => {
    global.__locationTaskHandlers[name] = handler;
  }),
}));

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
);

// expo-secure-store, where the auth token lives.
//
// jest-expo's own mock accepts setItemAsync and then returns undefined from
// getItemAsync — it never stores anything. Left as-is, every read misses,
// authService quietly falls through to its AsyncStorage path, and the suite
// reports green while the code that actually runs on a phone goes untested.
// This is a real in-memory store so reads return what was written.
global.__secureStore = new Map();
jest.mock('expo-secure-store', () => ({
  isAvailableAsync: jest.fn().mockResolvedValue(true),
  setItemAsync: jest.fn(async (key, value) => {
    global.__secureStore.set(key, String(value));
  }),
  getItemAsync: jest.fn(async (key) =>
    global.__secureStore.has(key) ? global.__secureStore.get(key) : null
  ),
  deleteItemAsync: jest.fn(async (key) => {
    global.__secureStore.delete(key);
  }),
}));

// Screens read useSafeAreaInsets() to clear the status bar and the gesture
// pill. Outside a SafeAreaProvider that hook throws, and tests render screens
// on their own — this is the mock the library ships for exactly that.
jest.mock('react-native-safe-area-context', () => {
  // The shipped mock is a *default* export, so requiring it directly hands
  // back { default: {...} } and every named import lands undefined.
  const mock = require('react-native-safe-area-context/jest/mock');
  return mock.default || mock;
});

// Keep test output readable — assertions cover behaviour, not log lines.
jest.spyOn(console, 'log').mockImplementation(() => {});
jest.spyOn(console, 'warn').mockImplementation(() => {});
