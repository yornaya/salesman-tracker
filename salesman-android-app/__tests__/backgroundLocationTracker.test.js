/**
 * Background location tracker tests.
 *
 * Two bugs are pinned here:
 *
 *  - Any error from locationAPI.report was treated as "offline" and queued, so
 *    a 401/403 (expired token, suspended account) queued forever.
 *  - The queue was only flushed on app start, 200 entries at a time, so a
 *    salesman offline for a day lost pings and needed several app restarts.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { locationAPI } from '../src/services/api';
import {
  LOCATION_TASK_NAME,
  flushLocationQueue,
} from '../src/location/backgroundLocationTracker';

jest.mock('../src/services/api', () => ({
  locationAPI: {
    report: jest.fn(),
    batchReport: jest.fn(),
  },
  isNetworkError: (error) => !error?.response,
}));

const QUEUE_KEY = 'location_queue';

/** Invoke the task body the way expo-task-manager would. */
const runTask = (latitude = 12.34, longitude = 56.78) =>
  global.__locationTaskHandlers[LOCATION_TASK_NAME]({
    data: { locations: [{ coords: { latitude, longitude } }] },
  });

const readQueue = async () => JSON.parse((await AsyncStorage.getItem(QUEUE_KEY)) || '[]');

const seedQueue = (count) =>
  AsyncStorage.setItem(
    QUEUE_KEY,
    JSON.stringify(
      Array.from({ length: count }, (_, i) => ({
        latitude: i,
        longitude: i,
        timestamp: new Date(1700000000000 + i * 1000).toISOString(),
      }))
    )
  );

const networkError = () => Object.assign(new Error('Network Error'), { response: undefined });
const httpError = (status) => Object.assign(new Error(`Request failed with status ${status}`), {
  response: { status },
});

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  locationAPI.batchReport.mockResolvedValue({ data: {} });
  Location.hasStartedLocationUpdatesAsync.mockResolvedValue(true);
});

describe('background location task', () => {
  test('queues the ping when the device is offline', async () => {
    locationAPI.report.mockRejectedValueOnce(networkError());

    await runTask(1.5, 2.5);

    const queue = await readQueue();
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({ latitude: 1.5, longitude: 2.5 });
    expect(queue[0].timestamp).toEqual(expect.any(String));
  });

  test.each([401, 403])('does NOT queue on %i — it stops tracking instead', async (status) => {
    locationAPI.report.mockRejectedValueOnce(httpError(status));

    await runTask();

    expect(await readQueue()).toHaveLength(0);
    expect(Location.stopLocationUpdatesAsync).toHaveBeenCalledWith(LOCATION_TASK_NAME);
  });

  test.each([401, 403])('leaves the stored token alone on %i', async (status) => {
    await AsyncStorage.setItem('employee_token', 'a-token');
    locationAPI.report.mockRejectedValueOnce(httpError(status));

    await runTask();

    // Wiping the token from a headless background thread signed the user out
    // with no UI feedback at all.
    expect(await AsyncStorage.getItem('employee_token')).toBe('a-token');
  });

  test('drops the ping on a 4xx that retrying cannot fix', async () => {
    locationAPI.report.mockRejectedValueOnce(httpError(400));

    await runTask();

    expect(await readQueue()).toHaveLength(0);
    expect(Location.stopLocationUpdatesAsync).not.toHaveBeenCalled();
  });

  test('drains the backlog once a report succeeds again', async () => {
    await seedQueue(5);
    locationAPI.report.mockResolvedValueOnce({ data: {} });

    await runTask();

    expect(locationAPI.batchReport).toHaveBeenCalledTimes(1);
    expect(await readQueue()).toHaveLength(0);
  });

  test('caps the queue at 500 entries, dropping the oldest', async () => {
    await seedQueue(500);
    locationAPI.report.mockRejectedValueOnce(networkError());

    await runTask(99, 99);

    const queue = await readQueue();
    expect(queue).toHaveLength(500);
    // Entry 0 was evicted; the newest ping is at the end.
    expect(queue[0].latitude).toBe(1);
    expect(queue[queue.length - 1]).toMatchObject({ latitude: 99, longitude: 99 });
  });
});

describe('flushLocationQueue', () => {
  test('does nothing when the queue is empty', async () => {
    const sent = await flushLocationQueue();

    expect(sent).toBe(0);
    expect(locationAPI.batchReport).not.toHaveBeenCalled();
  });

  test('sends a single batch when the queue fits in one', async () => {
    await seedQueue(50);

    expect(await flushLocationQueue()).toBe(50);
    expect(locationAPI.batchReport).toHaveBeenCalledTimes(1);
    expect(locationAPI.batchReport.mock.calls[0][0]).toHaveLength(50);
    expect(await AsyncStorage.getItem(QUEUE_KEY)).toBeNull();
  });

  // The old implementation sent at most 200 of a 500-cap queue per call, so a
  // full queue needed three app restarts to clear.
  test('drains a full 500-entry queue in one call, 200 at a time', async () => {
    await seedQueue(500);

    expect(await flushLocationQueue()).toBe(500);
    expect(locationAPI.batchReport).toHaveBeenCalledTimes(3);
    expect(locationAPI.batchReport.mock.calls.map(([b]) => b.length)).toEqual([200, 200, 100]);
    expect(await readQueue()).toHaveLength(0);
  });

  test('keeps the unsent remainder when a batch fails mid-drain', async () => {
    await seedQueue(500);
    locationAPI.batchReport
      .mockResolvedValueOnce({ data: {} })
      .mockRejectedValueOnce(networkError());

    expect(await flushLocationQueue()).toBe(200);

    // The accepted 200 are gone; the rest survive for the next attempt.
    expect(await readQueue()).toHaveLength(300);
  });

  test('sends entries oldest-first', async () => {
    await seedQueue(3);

    await flushLocationQueue();

    const batch = locationAPI.batchReport.mock.calls[0][0];
    expect(batch.map((e) => e.latitude)).toEqual([0, 1, 2]);
  });
});
