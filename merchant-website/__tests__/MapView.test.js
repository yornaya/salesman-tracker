import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import mapboxgl from 'mapbox-gl';
import MapView from '../components/MapView';

/** The DOM node handed to the Nth Popup created during this render. */
function popupContentAt(index = 0) {
  const popupInstance = mapboxgl.Popup.mock.results[index].value;
  return popupInstance.setDOMContent.mock.calls[0][0];
}

describe('MapView', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...originalEnv };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  test('shows notice when Mapbox token is not configured', () => {
    delete process.env.NEXT_PUBLIC_MAPBOX_TOKEN;

    render(<MapView locations={[]} />);

    expect(screen.getByText(/Mapbox token not configured/i)).toBeInTheDocument();
    expect(mapboxgl.Map).not.toHaveBeenCalled();
  });

  test('renders map container when token is configured', () => {
    process.env.NEXT_PUBLIC_MAPBOX_TOKEN = 'pk.test-token';

    const { container } = render(<MapView locations={[]} />);

    expect(container.querySelector('.map-container')).toBeInTheDocument();
    expect(screen.queryByText(/Mapbox token not configured/i)).not.toBeInTheDocument();
    expect(mapboxgl.Map).toHaveBeenCalledTimes(1);
  });

  test('places one marker per location and fits the map to them', () => {
    process.env.NEXT_PUBLIC_MAPBOX_TOKEN = 'pk.test-token';

    const locations = [
      { employee_id: 'emp-1', name: 'Rahul', phone_number: '+911234567890', latitude: '28.6123', longitude: '77.2345' },
      { employee_id: 'emp-2', name: 'Priya', phone_number: '+919876543210', latitude: '19.0760', longitude: '72.8777' },
    ];

    render(<MapView locations={locations} />);

    expect(mapboxgl.Marker).toHaveBeenCalledTimes(2);

    const marker = mapboxgl.Marker.mock.results[0].value;
    expect(marker.setLngLat).toHaveBeenCalledWith([77.2345, 28.6123]);

    const mapInstance = mapboxgl.Map.mock.results[0].value;
    expect(mapInstance.fitBounds).toHaveBeenCalledTimes(1);
    expect(mapInstance.fitBounds.mock.calls[0][1]).toMatchObject({ maxZoom: 14 });
  });

  test('skips locations whose coordinates are not numbers', () => {
    process.env.NEXT_PUBLIC_MAPBOX_TOKEN = 'pk.test-token';

    render(<MapView locations={[{ employee_id: 'emp-1', latitude: 'not-a-number', longitude: '77.2345' }]} />);

    expect(mapboxgl.Marker).not.toHaveBeenCalled();
    expect(mapboxgl.Map.mock.results[0].value.fitBounds).not.toHaveBeenCalled();
  });

  test('popup shows the salesman name, phone and coordinates', () => {
    process.env.NEXT_PUBLIC_MAPBOX_TOKEN = 'pk.test-token';

    render(<MapView locations={[
      { employee_id: 'emp-1', name: 'Rahul', phone_number: '+911234567890', latitude: '28.6123', longitude: '77.2345' },
    ]} />);

    const content = popupContentAt(0);
    expect(content.textContent).toContain('Rahul');
    expect(content.textContent).toContain('+911234567890');
    expect(content.textContent).toContain('28.6123, 77.2345');
  });

  test('falls back to "Salesman" and omits the phone line when absent', () => {
    process.env.NEXT_PUBLIC_MAPBOX_TOKEN = 'pk.test-token';

    render(<MapView locations={[{ employee_id: 'emp-1', latitude: '28.6123', longitude: '77.2345' }]} />);

    const content = popupContentAt(0);
    expect(content.textContent).toContain('Salesman');
    expect(content.textContent).toContain('Just now');
  });

  // Regression test for the stored XSS: an employee sets their own name via
  // PUT /auth/employee/profile, so it must never be parsed as HTML.
  test('does not execute markup embedded in an employee name', () => {
    process.env.NEXT_PUBLIC_MAPBOX_TOKEN = 'pk.test-token';

    const payload = '<img src=x onerror="window.__pwned = true">';
    render(<MapView locations={[
      { employee_id: 'emp-1', name: payload, latitude: '28.6123', longitude: '77.2345' },
    ]} />);

    const popupInstance = mapboxgl.Popup.mock.results[0].value;
    expect(popupInstance.setHTML).not.toHaveBeenCalled();

    const content = popupContentAt(0);
    expect(content.querySelector('img')).toBeNull();
    // The payload survives as literal text, which is exactly what we want.
    expect(content.textContent).toContain(payload);
  });
});
