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

// Keep test output readable — assertions cover behaviour, not log lines.
jest.spyOn(console, 'log').mockImplementation(() => {});
jest.spyOn(console, 'warn').mockImplementation(() => {});
