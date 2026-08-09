/**
 * The logout path must always finish, and must never feed itself.
 *
 * Observed in Expo Go: a 401 triggered logout, logout called
 * stopBackgroundTracking, and stopLocationUpdatesAsync rejected with
 * TaskNotFoundException because Expo Go never registers the task. That throw
 * escaped, so clearAuth() never ran — the app stayed signed in against a dead
 * session, every later request 401'd, and reporting "tracking stopped" re-
 * entered logout each time. The result was a wall of 429s and then 401s.
 *
 * These cover the two properties that make that impossible: stopping never
 * throws, and the request logout makes cannot itself trigger logout.
 */

import * as Location from 'expo-location';
import { stopBackgroundTracking, reportTrackingState } from '../src/location/backgroundLocationTracker';
import { locationAPI } from '../src/services/api';

jest.mock('../src/services/api', () => ({
  locationAPI: {
    setTracking: jest.fn(),
    report: jest.fn(),
    batchReport: jest.fn(),
  },
  isNetworkError: (e) => !e?.response,
}));

jest.mock('expo-location', () => ({
  hasStartedLocationUpdatesAsync: jest.fn(),
  stopLocationUpdatesAsync: jest.fn(),
  startLocationUpdatesAsync: jest.fn(),
  Accuracy: { Balanced: 3 },
}));

jest.mock('expo-task-manager', () => ({ defineTask: jest.fn() }));

beforeEach(() => {
  jest.clearAllMocks();
  locationAPI.setTracking.mockResolvedValue({ data: {} });
});

describe('stopping tracking', () => {
  test('does not throw when the task was never registered', async () => {
    // Exactly what Expo Go does on Android: it has no background location, so
    // the task does not exist to be stopped.
    Location.hasStartedLocationUpdatesAsync.mockResolvedValue(true);
    Location.stopLocationUpdatesAsync.mockRejectedValue(
      new Error("Task 'BACKGROUND_LOCATION_TASK' not found for app ID '@ayanroy/salesman-app'.")
    );

    await expect(stopBackgroundTracking()).resolves.toBeUndefined();
  });

  test('still tells the server it stopped, even when the task could not be stopped', async () => {
    Location.hasStartedLocationUpdatesAsync.mockResolvedValue(true);
    Location.stopLocationUpdatesAsync.mockRejectedValue(new Error('TaskNotFoundException'));

    await stopBackgroundTracking();

    // Otherwise the salesman's pin would sit on the merchant's map after they
    // signed out.
    expect(locationAPI.setTracking).toHaveBeenCalledWith(false);
  });

  test('does not throw when even the lookup fails', async () => {
    Location.hasStartedLocationUpdatesAsync.mockRejectedValue(new Error('module unavailable'));

    await expect(stopBackgroundTracking()).resolves.toBeUndefined();
  });

  test('does not throw when the server rejects the report', async () => {
    Location.hasStartedLocationUpdatesAsync.mockResolvedValue(false);
    locationAPI.setTracking.mockRejectedValue({ response: { status: 401 } });

    // This is the call that used to bounce back into logout.
    await expect(stopBackgroundTracking()).resolves.toBeUndefined();
  });

  test('stops the task normally when there is one', async () => {
    Location.hasStartedLocationUpdatesAsync.mockResolvedValue(true);
    Location.stopLocationUpdatesAsync.mockResolvedValue(undefined);

    await stopBackgroundTracking();

    expect(Location.stopLocationUpdatesAsync).toHaveBeenCalled();
    expect(locationAPI.setTracking).toHaveBeenCalledWith(false);
  });

  test('skips the stop call when nothing is running', async () => {
    Location.hasStartedLocationUpdatesAsync.mockResolvedValue(false);

    await stopBackgroundTracking();

    expect(Location.stopLocationUpdatesAsync).not.toHaveBeenCalled();
    // Reported anyway: the flag may still be set from a session that ended
    // without ever saying so.
    expect(locationAPI.setTracking).toHaveBeenCalledWith(false);
  });
});

describe('reporting tracking state', () => {
  test.each([
    ['a 401', { response: { status: 401 } }],
    ['a 429', { response: { status: 429 } }],
    ['no network', new Error('Network Error')],
  ])('swallows %s', async (_label, err) => {
    locationAPI.setTracking.mockRejectedValue(err);

    await expect(reportTrackingState(false)).resolves.toBeUndefined();
  });
});
