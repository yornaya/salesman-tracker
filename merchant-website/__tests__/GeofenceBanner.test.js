/**
 * The standing out-of-area warning on the dashboard.
 *
 * The first version was driven only by socket events, so a merchant who opened
 * the dashboard *after* a salesman wandered off saw nothing at all — the event
 * had already been and gone. It now reads the open breaches from the server, so
 * the warning survives a reload and is a standing reminder rather than a moment.
 */

import '@testing-library/jest-dom';
import { render, screen, waitFor, act } from '@testing-library/react';
import { useRouter } from 'next/router';
import Cookies from 'js-cookie';
import DashboardPage from '../pages/dashboard';
import { locationAPI, employeeAPI, orderAPI, inventoryAPI, clientAPI } from '../services/api';

const OPEN_BREACH = {
  event_id: 'ev-1',
  employee_id: 'emp-1',
  employee_name: 'Asha',
  latitude: '28.6600',
  longitude: '77.2400',
  distance_m: 3200,
  radius_m: 500,
  started_at: new Date(Date.now() - 25 * 60 * 1000).toISOString(),
  returned_at: null,
};

beforeEach(() => {
  jest.clearAllMocks();
  useRouter.mockReturnValue({ pathname: '/dashboard', push: jest.fn() });
  Cookies.get.mockReturnValue('a-token');

  employeeAPI.list.mockResolvedValue({ data: { employees: [], total: 0 } });
  employeeAPI.getLocations.mockResolvedValue({ data: { locations: [] } });
  orderAPI.stats.mockResolvedValue({ data: { total: 0, active: 0 } });
  inventoryAPI.list.mockResolvedValue({ data: { products: [], total: 0 } });
  clientAPI.list.mockResolvedValue({ data: { clients: [], total: 0 } });
  locationAPI.getGeofenceEvents.mockResolvedValue({ data: { events: [], open: [] } });
});

describe('on load', () => {
  test('asks the server who is currently outside', async () => {
    render(<DashboardPage />);

    // Without this the banner only ever knows about breaches that happened
    // while this exact tab was open.
    await waitFor(() => expect(locationAPI.getGeofenceEvents).toHaveBeenCalled());
  });

  test('shows nothing when everyone is where they should be', async () => {
    render(<DashboardPage />);

    await waitFor(() => expect(locationAPI.getGeofenceEvents).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('warns about a breach that started before the page was opened', async () => {
    locationAPI.getGeofenceEvents.mockResolvedValue({
      data: { events: [OPEN_BREACH], open: [OPEN_BREACH] },
    });

    render(<DashboardPage />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/1 salesman outside/i);
    expect(alert).toHaveTextContent('Asha');
  });

  test('says how far out and how far the fence reaches', async () => {
    locationAPI.getGeofenceEvents.mockResolvedValue({
      data: { events: [OPEN_BREACH], open: [OPEN_BREACH] },
    });

    render(<DashboardPage />);

    const alert = await screen.findByRole('alert');
    // 3200m from a 500m fence = 2700m past the boundary, shown in km.
    expect(alert).toHaveTextContent(/2\.7 km beyond a 500 m area/);
  });

  test('says how long they have been out', async () => {
    locationAPI.getGeofenceEvents.mockResolvedValue({
      data: { events: [OPEN_BREACH], open: [OPEN_BREACH] },
    });

    render(<DashboardPage />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/out for 25 min/);
  });

  test('pluralises when several are out', async () => {
    const second = { ...OPEN_BREACH, event_id: 'ev-2', employee_id: 'emp-2', employee_name: 'Ravi' };
    locationAPI.getGeofenceEvents.mockResolvedValue({
      data: { events: [], open: [OPEN_BREACH, second] },
    });

    render(<DashboardPage />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/2 salesmen outside/i);
    expect(alert).toHaveTextContent('Ravi');
  });

  test('offers to show each one on the map', async () => {
    locationAPI.getGeofenceEvents.mockResolvedValue({
      data: { events: [], open: [OPEN_BREACH] },
    });

    render(<DashboardPage />);

    await screen.findByRole('alert');
    expect(screen.getByRole('button', { name: /Show on map/i })).toBeInTheDocument();
  });

  test('survives a failed read without taking the dashboard with it', async () => {
    locationAPI.getGeofenceEvents.mockRejectedValue(new Error('network'));

    render(<DashboardPage />);

    // The dashboard is the merchant's main view; a geofence read failing must
    // not blank it.
    await waitFor(() => expect(screen.getByText(/Real-time overview/i)).toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('staying current', () => {
  beforeEach(() => jest.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => jest.useRealTimers());

  test('re-checks the server so a missed return clears itself', async () => {
    locationAPI.getGeofenceEvents.mockResolvedValue({
      data: { events: [], open: [OPEN_BREACH] },
    });

    render(<DashboardPage />);
    await screen.findByRole('alert');

    // The salesman came back but the socket event never arrived.
    locationAPI.getGeofenceEvents.mockResolvedValue({ data: { events: [], open: [] } });
    await act(async () => { jest.advanceTimersByTime(60000); });

    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });
});
