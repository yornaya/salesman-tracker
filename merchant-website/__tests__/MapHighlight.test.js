/**
 * The temporary pin dropped when a past ping is clicked.
 *
 * Clicking a log entry should show where that salesman was, then clear itself
 * after five seconds — a historic position left sitting among the live pins
 * would misrepresent where people currently are.
 */

process.env.NEXT_PUBLIC_MAPBOX_TOKEN = 'pk.test-token-for-jest';

import '@testing-library/jest-dom';
import { render, act } from '@testing-library/react';
import mapboxgl from 'mapbox-gl';
import MapView, { HIGHLIGHT_MS } from '../components/MapView';

const PING = {
  log_id: 'log-1',
  employee_id: '44444444-4444-4444-8444-444444444444',
  employee_name: 'Asha',
  latitude: 28.6139,
  longitude: 77.209,
  timestamp: '2026-03-08T09:05:00Z',
};

/** Every Marker instance the component built, in creation order. */
const markers = () => mapboxgl.Marker.mock.results.map((r) => r.value);
const lastMarker = () => markers()[markers().length - 1];

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
});

afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

// No live salesmen and no clients, so the only marker built is the highlight.
const renderMap = (highlight = null) =>
  render(<MapView locations={[]} clients={[]} highlight={highlight} />);

describe('highlighting a past ping', () => {
  test('drops no marker until a ping is clicked', () => {
    renderMap(null);
    expect(mapboxgl.Marker).not.toHaveBeenCalled();
  });

  test('drops a marker at the ping position', () => {
    renderMap({ ...PING });

    expect(mapboxgl.Marker).toHaveBeenCalledTimes(1);
    expect(lastMarker().setLngLat).toHaveBeenCalledWith([77.209, 28.6139]);
    expect(lastMarker().addTo).toHaveBeenCalled();
  });

  test('the marker is still there just before the timeout', () => {
    renderMap({ ...PING });
    const marker = lastMarker();

    act(() => { jest.advanceTimersByTime(HIGHLIGHT_MS - 100); });

    expect(marker.remove).not.toHaveBeenCalled();
  });

  test('the marker clears itself after five seconds', () => {
    renderMap({ ...PING });
    const marker = lastMarker();

    act(() => { jest.advanceTimersByTime(HIGHLIGHT_MS); });

    expect(marker.remove).toHaveBeenCalled();
    expect(HIGHLIGHT_MS).toBe(5000);
  });

  test('a second click replaces the first marker rather than stacking', () => {
    const { rerender } = renderMap({ ...PING });
    const first = lastMarker();

    act(() => { jest.advanceTimersByTime(1000); });
    rerender(<MapView locations={[]} clients={[]} highlight={{ ...PING, _shownAt: 2 }} />);

    expect(first.remove).toHaveBeenCalled();
    expect(mapboxgl.Marker).toHaveBeenCalledTimes(2);
  });

  test('clicking the same ping again restarts the countdown', () => {
    const { rerender } = renderMap({ ...PING, _shownAt: 1 });

    act(() => { jest.advanceTimersByTime(4000); });
    rerender(<MapView locations={[]} clients={[]} highlight={{ ...PING, _shownAt: 2 }} />);
    const second = lastMarker();

    // 4s into the first countdown; the replacement gets its own full 5s.
    act(() => { jest.advanceTimersByTime(4000); });
    expect(second.remove).not.toHaveBeenCalled();

    act(() => { jest.advanceTimersByTime(1000); });
    expect(second.remove).toHaveBeenCalled();
  });

  test('unmounting mid-countdown clears the marker', () => {
    const { unmount } = renderMap({ ...PING });
    const marker = lastMarker();

    unmount();

    // Otherwise the timer fires against a map that no longer exists.
    expect(marker.remove).toHaveBeenCalled();
  });

  test.each([
    ['a missing latitude', { ...PING, latitude: null }],
    ['a non-numeric longitude', { ...PING, longitude: 'east' }],
  ])('ignores %s', (_label, bad) => {
    renderMap(bad);
    expect(mapboxgl.Marker).not.toHaveBeenCalled();
  });

  test('carries a popup naming the salesman and the time', () => {
    renderMap({ ...PING });

    expect(lastMarker().setPopup).toHaveBeenCalled();
    expect(mapboxgl.Popup).toHaveBeenCalled();
    const popup = mapboxgl.Popup.mock.results[0].value;
    // Names are salesman-supplied, so the popup must take DOM nodes, never a
    // string parsed as HTML.
    expect(popup.setDOMContent).toHaveBeenCalled();
    expect(popup.setHTML).not.toHaveBeenCalled();
  });
});
