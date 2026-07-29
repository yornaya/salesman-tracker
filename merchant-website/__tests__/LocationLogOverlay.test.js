/**
 * The per-salesman location log panel.
 *
 * One interleaved feed made it impossible to follow a single person. The panel
 * now shows a compact roster and loads a salesman's pings only when their row
 * is opened, so each paginates independently.
 */

import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import LocationLogOverlay from '../components/LocationLogOverlay';
import { locationAPI } from '../services/api';

const ASHA = '44444444-4444-4444-8444-444444444444';
const RAVI = '55555555-5555-4555-8555-555555555555';

const SUMMARY = [
  { employee_id: ASHA, employee_name: 'Asha', is_tracking: true, ping_count: 42, last_timestamp: new Date().toISOString() },
  { employee_id: RAVI, employee_name: 'Ravi', is_tracking: false, ping_count: 7, last_timestamp: '2026-03-08T09:05:00Z' },
];

const pingsFor = (name, n = 2) =>
  Array.from({ length: n }, (_, i) => ({
    log_id: `${name}-log-${i}`,
    employee_id: name === 'Asha' ? ASHA : RAVI,
    employee_name: name,
    latitude: 28.6139 + i,
    longitude: 77.209 + i,
    timestamp: new Date().toISOString(),
  }));

/** Open the panel itself. */
const openPanel = () => fireEvent.click(screen.getByRole('button', { name: /Location Log/i }));

/** Expand one salesman's section. */
const openSalesman = (name) =>
  fireEvent.click(screen.getByRole('button', { name: new RegExp(name) }));

beforeEach(() => {
  jest.clearAllMocks();
  locationAPI.getPingSummary.mockResolvedValue({ data: { salesmen: SUMMARY } });
  locationAPI.getRecentPings.mockResolvedValue({
    data: { pings: pingsFor('Asha'), total: 42 },
  });
});

describe('the roster', () => {
  test('lists every salesman who has pinged', async () => {
    render(<LocationLogOverlay />);
    openPanel();

    await waitFor(() => expect(screen.getByRole('button', { name: /Asha/ })).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /Ravi/ })).toBeInTheDocument();
  });

  test('shows each salesman ping count without loading their pings', async () => {
    render(<LocationLogOverlay />);
    openPanel();

    await waitFor(() => expect(screen.getByRole('button', { name: /Asha.*42/ })).toBeInTheDocument());
    // The roster alone must not pull anybody's pings — that is the point of
    // splitting the summary out.
    expect(locationAPI.getRecentPings).not.toHaveBeenCalled();
  });

  test('says so when nobody has pinged', async () => {
    locationAPI.getPingSummary.mockResolvedValue({ data: { salesmen: [] } });
    render(<LocationLogOverlay />);
    openPanel();

    await waitFor(() => expect(screen.getByText(/No location pings yet/i)).toBeInTheDocument());
  });

  test('survives a failed roster fetch', async () => {
    locationAPI.getPingSummary.mockRejectedValue(new Error('network'));
    render(<LocationLogOverlay />);
    openPanel();

    // The map is the primary view; this panel failing must not blank the page.
    await waitFor(() => expect(screen.getByText(/No location pings yet/i)).toBeInTheDocument());
  });
});

describe('expanding a salesman', () => {
  test('fetches only that salesman pings', async () => {
    render(<LocationLogOverlay />);
    openPanel();
    await waitFor(() => expect(screen.getByRole('button', { name: /Asha/ })).toBeInTheDocument());

    openSalesman('Asha');

    await waitFor(() => expect(locationAPI.getRecentPings).toHaveBeenCalled());
    expect(locationAPI.getRecentPings).toHaveBeenCalledWith(
      expect.objectContaining({ employeeId: ASHA, page: 1 })
    );
  });

  test('shows that salesman coordinates', async () => {
    render(<LocationLogOverlay />);
    openPanel();
    await waitFor(() => expect(screen.getByRole('button', { name: /Asha/ })).toBeInTheDocument());

    openSalesman('Asha');

    await waitFor(() => expect(screen.getByText(/28\.6139, 77\.2090/)).toBeInTheDocument());
  });

  test('only one salesman is open at a time', async () => {
    render(<LocationLogOverlay />);
    openPanel();
    await waitFor(() => expect(screen.getByRole('button', { name: /Asha/ })).toBeInTheDocument());

    openSalesman('Asha');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Asha/ })).toHaveAttribute('aria-expanded', 'true')
    );

    openSalesman('Ravi');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Ravi/ })).toHaveAttribute('aria-expanded', 'true')
    );
    // The panel stays short no matter how many salesmen there are.
    expect(screen.getByRole('button', { name: /Asha/ })).toHaveAttribute('aria-expanded', 'false');
  });

  test('clicking an open salesman collapses them', async () => {
    render(<LocationLogOverlay />);
    openPanel();
    await waitFor(() => expect(screen.getByRole('button', { name: /Asha/ })).toBeInTheDocument());

    openSalesman('Asha');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Asha/ })).toHaveAttribute('aria-expanded', 'true')
    );

    openSalesman('Asha');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Asha/ })).toHaveAttribute('aria-expanded', 'false')
    );
  });

  test('each salesman paginates on their own count, not a merged one', async () => {
    render(<LocationLogOverlay />);
    openPanel();
    await waitFor(() => expect(screen.getByRole('button', { name: /Asha/ })).toBeInTheDocument());

    openSalesman('Asha');

    await waitFor(() => expect(locationAPI.getRecentPings).toHaveBeenCalled());
    const params = locationAPI.getRecentPings.mock.calls[0][0];
    expect(params.employeeId).toBe(ASHA);
    expect(params.limit).toBeGreaterThan(0);
  });
});

describe('clicking a ping', () => {
  test('hands the whole ping up, so the map can pin it', async () => {
    const onPingClick = jest.fn();
    render(<LocationLogOverlay onPingClick={onPingClick} />);
    openPanel();
    await waitFor(() => expect(screen.getByRole('button', { name: /Asha/ })).toBeInTheDocument());

    openSalesman('Asha');
    await waitFor(() => expect(screen.getByText(/28\.6139, 77\.2090/)).toBeInTheDocument());

    fireEvent.click(screen.getByText(/28\.6139, 77\.2090/).closest('button'));

    expect(onPingClick).toHaveBeenCalledWith(
      expect.objectContaining({
        latitude: 28.6139,
        longitude: 77.209,
        employee_id: ASHA,
        employee_name: 'Asha',
      })
    );
  });
});

describe('live pings', () => {
  const livePing = (id) => ({
    _pingId: id,
    logId: `live-${id}`,
    employeeId: ASHA,
    employeeName: 'Asha',
    latitude: 12.34,
    longitude: 56.78,
    timestamp: new Date().toISOString(),
  });

  test('bump the roster count even while collapsed', async () => {
    const { rerender } = render(<LocationLogOverlay livePings={[]} />);
    openPanel();
    await waitFor(() => expect(screen.getByRole('button', { name: /Asha.*42/ })).toBeInTheDocument());

    rerender(<LocationLogOverlay livePings={[livePing(1)]} />);

    await waitFor(() => expect(screen.getByRole('button', { name: /Asha.*43/ })).toBeInTheDocument());
    // Still no per-salesman fetch: the roster updated in place.
    expect(locationAPI.getRecentPings).not.toHaveBeenCalled();
  });

  test('a first-ever ping adds that salesman to the roster', async () => {
    locationAPI.getPingSummary.mockResolvedValue({ data: { salesmen: [] } });
    const { rerender } = render(<LocationLogOverlay livePings={[]} />);
    openPanel();
    await waitFor(() => expect(screen.getByText(/No location pings yet/i)).toBeInTheDocument());

    rerender(<LocationLogOverlay livePings={[livePing(1)]} />);

    await waitFor(() => expect(screen.getByRole('button', { name: /Asha/ })).toBeInTheDocument());
  });

  test('appear in the open section without a refetch', async () => {
    const { rerender } = render(<LocationLogOverlay livePings={[]} />);
    openPanel();
    await waitFor(() => expect(screen.getByRole('button', { name: /Asha/ })).toBeInTheDocument());

    openSalesman('Asha');
    await waitFor(() => expect(screen.getByText(/28\.6139, 77\.2090/)).toBeInTheDocument());
    const before = locationAPI.getRecentPings.mock.calls.length;

    rerender(<LocationLogOverlay livePings={[livePing(1)]} />);

    await waitFor(() => expect(screen.getByText(/12\.3400, 56\.7800/)).toBeInTheDocument());
    expect(locationAPI.getRecentPings).toHaveBeenCalledTimes(before);
  });

  test('the same live ping is not counted twice', async () => {
    const ping = livePing(1);
    const { rerender } = render(<LocationLogOverlay livePings={[]} />);
    openPanel();
    await waitFor(() => expect(screen.getByRole('button', { name: /Asha.*42/ })).toBeInTheDocument());

    rerender(<LocationLogOverlay livePings={[ping]} />);
    await waitFor(() => expect(screen.getByRole('button', { name: /Asha.*43/ })).toBeInTheDocument());

    // A re-render with the same array must not re-apply it.
    rerender(<LocationLogOverlay livePings={[ping]} />);
    await waitFor(() => expect(screen.getByRole('button', { name: /Asha.*43/ })).toBeInTheDocument());
  });
});
