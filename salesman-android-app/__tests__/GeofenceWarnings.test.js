/**
 * The two halves of the out-of-area warning.
 *
 * The popup carries the urgency and can be dismissed once read; the pinned
 * banner carries the fact and stays for as long as the salesman is outside.
 * Dismissing one must not silence the other — that is the whole reason there
 * are two.
 */

import React from 'react';
import { render, screen, act, waitFor, fireEvent } from '@testing-library/react-native';
import GeofenceBanner from '../src/components/GeofenceBanner';
import GeofenceAlertPopup from '../src/components/GeofenceAlertPopup';
import { readGeofenceState } from '../src/location/geofenceAlerts';

// Two of these wait out a real 5s poll interval, and the first render in a
// React Native suite pays a one-off setup cost. Jest's 5s default killed a
// test mid-act, and the half-torn-down renderer then broke every test after it.
jest.setTimeout(30000);

jest.mock('../src/location/geofenceAlerts', () => ({
  readGeofenceState: jest.fn(),
}));

const OUTSIDE = () => ({
  outside: true,
  distanceM: 3200,
  radiusM: 500,
  overshootM: 2700,
  at: Date.now(),
});

const INSIDE = () => ({
  outside: false,
  distanceM: 120,
  radiusM: 500,
  overshootM: 0,
  at: Date.now(),
});

beforeEach(() => {
  jest.clearAllMocks();
});

describe('the pinned banner', () => {
  test('shows while the salesman is outside', async () => {
    readGeofenceState.mockResolvedValue(OUTSIDE());
    render(<GeofenceBanner />);

    await waitFor(() => expect(screen.getByText(/Outside your working area/)).toBeTruthy());
    expect(screen.getByText(/2\.7 km beyond the 500 m area/)).toBeTruthy();
  });

  test('shows nothing while they are inside', async () => {
    readGeofenceState.mockResolvedValue(INSIDE());
    render(<GeofenceBanner />);

    await act(async () => {});
    expect(screen.queryByText(/Outside your working area/)).toBeNull();
  });

  test('shows nothing when there is no fence at all', async () => {
    readGeofenceState.mockResolvedValue(null);
    render(<GeofenceBanner />);

    await act(async () => {});
    expect(screen.queryByText(/Outside your working area/)).toBeNull();
  });

  // A verdict from a session that has since stopped would otherwise claim the
  // salesman is out of area when nothing is being tracked.
  test('ignores a verdict older than the staleness window', async () => {
    readGeofenceState.mockResolvedValue({
      ...OUTSIDE(),
      at: Date.now() - 5 * 60 * 1000,
    });
    render(<GeofenceBanner />);

    await act(async () => {});
    expect(screen.queryByText(/Outside your working area/)).toBeNull();
  });

  test('cannot be dismissed — it is the standing reminder', async () => {
    readGeofenceState.mockResolvedValue(OUTSIDE());
    render(<GeofenceBanner />);

    await waitFor(() => expect(screen.getByText(/Outside your working area/)).toBeTruthy());
    expect(screen.queryByLabelText('Dismiss working area warning')).toBeNull();
  });
});

describe('the centre popup', () => {
  test('shows while the salesman is outside', async () => {
    readGeofenceState.mockResolvedValue(OUTSIDE());
    render(<GeofenceAlertPopup />);

    await waitFor(() => expect(screen.getByText(/Outside your working area/)).toBeTruthy());
    expect(screen.getByLabelText('Dismiss working area warning')).toBeTruthy();
  });

  test('can be dismissed', async () => {
    readGeofenceState.mockResolvedValue(OUTSIDE());
    render(<GeofenceAlertPopup />);

    await waitFor(() => expect(screen.getByText(/Outside your working area/)).toBeTruthy());
    fireEvent.press(screen.getByLabelText('Dismiss working area warning'));

    await waitFor(() => expect(screen.queryByText(/Outside your working area/)).toBeNull());
  });

  // Dismissing hides this crossing, not the fence. A salesman who keeps going
  // is told again rather than silently ignored.
  test('comes back on a newer reading', async () => {
    const first = OUTSIDE();
    readGeofenceState.mockResolvedValue(first);
    render(<GeofenceAlertPopup />);

    await waitFor(() => expect(screen.getByText(/Outside your working area/)).toBeTruthy());
    fireEvent.press(screen.getByLabelText('Dismiss working area warning'));
    await waitFor(() => expect(screen.queryByText(/Outside your working area/)).toBeNull());

    readGeofenceState.mockResolvedValue({ ...first, at: first.at + 60000, overshootM: 3000 });
    await act(async () => { await new Promise((r) => setTimeout(r, 5200)); });

    await waitFor(() => expect(screen.getByText(/Outside your working area/)).toBeTruthy());
  });
});

describe('the two together', () => {
  test('both show at once', async () => {
    readGeofenceState.mockResolvedValue(OUTSIDE());
    render(
      <>
        <GeofenceBanner />
        <GeofenceAlertPopup />
      </>
    );

    await waitFor(() => expect(screen.getAllByText(/Outside your working area/).length).toBe(2));
  });

  test('dismissing the popup leaves the pinned banner in place', async () => {
    readGeofenceState.mockResolvedValue(OUTSIDE());
    render(
      <>
        <GeofenceBanner />
        <GeofenceAlertPopup />
      </>
    );

    await waitFor(() => expect(screen.getAllByText(/Outside your working area/).length).toBe(2));
    fireEvent.press(screen.getByLabelText('Dismiss working area warning'));

    // The urgent half goes; the standing half stays.
    await waitFor(() => expect(screen.getAllByText(/Outside your working area/).length).toBe(1));
    expect(screen.queryByLabelText('Dismiss working area warning')).toBeNull();
  });

  test('both stop reading once unmounted', async () => {
    readGeofenceState.mockResolvedValue(OUTSIDE());
    const view = render(
      <>
        <GeofenceBanner />
        <GeofenceAlertPopup />
      </>
    );

    await waitFor(() => expect(readGeofenceState).toHaveBeenCalled());
    view.unmount();
    const afterUnmount = readGeofenceState.mock.calls.length;

    // Each consumer owns its own interval, so each must clear it. A leaked one
    // would keep polling storage for the life of the process.
    await act(async () => { await new Promise((r) => setTimeout(r, 5200)); });
    expect(readGeofenceState).toHaveBeenCalledTimes(afterUnmount);
  });
});
