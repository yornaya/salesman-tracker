import '@testing-library/jest-dom';
import { render } from '@testing-library/react';
import mapboxgl from 'mapbox-gl';
import MapView from '../components/MapView';
import { colorForEmployee, CLIENT_COLOR, SALESMAN_COLORS } from '../lib/markerColors';

const salesman = (id, extra = {}) => ({
  employee_id: id, name: `Salesman ${id}`, phone_number: '+911234567890',
  latitude: '28.6139', longitude: '77.2090', ...extra,
});
const client = (id, extra = {}) => ({
  client_id: id, business_name: `Shop ${id}`, phone_number: '+919811223344',
  latitude: '28.61', longitude: '77.21', ...extra,
});

/** The DOM element handed to the Nth Marker constructed this render. */
const markerElementAt = (i) => mapboxgl.Marker.mock.calls[i][0].element;
const markerOptionsAt = (i) => mapboxgl.Marker.mock.calls[i][0];

describe('map markers', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...originalEnv, NEXT_PUBLIC_MAPBOX_TOKEN: 'pk.test-token' };
  });

  afterAll(() => { process.env = originalEnv; });

  // The regression that made pins drift while panning: Mapbox positions a
  // marker by writing `transform: translate(...)` onto the element you give it,
  // so any transform of our own is overwritten every frame.
  test('no marker element sets its own CSS transform', () => {
    render(<MapView locations={[salesman('e1'), salesman('e2')]} clients={[client('c1')]} />);

    expect(mapboxgl.Marker).toHaveBeenCalledTimes(3);
    for (let i = 0; i < 3; i++) {
      expect(markerElementAt(i).style.transform).toBe('');
    }
  });

  test('salesman pins are anchored centre, client pins at their tip', () => {
    render(<MapView locations={[salesman('e1')]} clients={[client('c1')]} />);

    const anchors = mapboxgl.Marker.mock.calls.map(([opts]) => opts.anchor);
    expect(anchors).toContain('center');
    expect(anchors).toContain('bottom');
  });

  test('clients render in red', () => {
    render(<MapView locations={[]} clients={[client('c1')]} />);

    expect(markerElementAt(0).innerHTML).toContain(CLIENT_COLOR);
  });

  test('each salesman gets a colour, and never red', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    render(<MapView locations={ids.map((i) => salesman(i))} clients={[]} />);

    ids.forEach((_, i) => {
      const bg = markerElementAt(i).style.background;
      expect(bg).not.toBe('');
      // rgb(239, 68, 68) is CLIENT_COLOR — reserved, must never be a salesman.
      expect(bg).not.toMatch(/239,\s*68,\s*68/);
    });
  });

  test('skips coordinates that are not numbers', () => {
    render(<MapView locations={[salesman('e1', { latitude: 'nope' })]} clients={[]} />);
    expect(mapboxgl.Marker).not.toHaveBeenCalled();
  });

  test('does not refit the camera when pins only move', () => {
    const { rerender } = render(<MapView locations={[salesman('e1')]} clients={[]} />);
    const map = mapboxgl.Map.mock.results[0].value;
    expect(map.fitBounds).toHaveBeenCalledTimes(1);

    // Same salesman, new position — refitting here would yank the map back
    // while the merchant is panning it.
    rerender(<MapView locations={[salesman('e1', { latitude: '29.0' })]} clients={[]} />);
    expect(map.fitBounds).toHaveBeenCalledTimes(1);
  });

  test('refits when a different salesman appears', () => {
    const { rerender } = render(<MapView locations={[salesman('e1')]} clients={[]} />);
    const map = mapboxgl.Map.mock.results[0].value;

    rerender(<MapView locations={[salesman('e1'), salesman('e2')]} clients={[]} />);
    expect(map.fitBounds).toHaveBeenCalledTimes(2);
  });

  test('popups use setDOMContent, never setHTML', () => {
    render(<MapView locations={[salesman('e1', { name: '<img src=x onerror=alert(1)>' })]} clients={[client('c1')]} />);

    for (const result of mapboxgl.Popup.mock.results) {
      expect(result.value.setHTML).not.toHaveBeenCalled();
      expect(result.value.setDOMContent).toHaveBeenCalled();
    }
  });
});

describe('colorForEmployee', () => {
  test('is stable for the same id', () => {
    expect(colorForEmployee('emp-1')).toBe(colorForEmployee('emp-1'));
  });

  test('always returns a colour from the palette', () => {
    for (const id of ['a', 'bb', 'ccc', 'uuid-1234-5678', '', null, undefined]) {
      expect(SALESMAN_COLORS).toContain(colorForEmployee(id));
    }
  });

  test('red is reserved for clients and absent from the salesman palette', () => {
    expect(SALESMAN_COLORS).not.toContain(CLIENT_COLOR);
  });

  test('spreads ids across the palette rather than collapsing to one colour', () => {
    const used = new Set(
      Array.from({ length: 40 }, (_, i) => colorForEmployee(`employee-uuid-${i}`))
    );
    expect(used.size).toBeGreaterThan(1);
  });
});
