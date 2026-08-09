/**
 * The Inventory tab, now the whole catalogue.
 *
 * It read the products endpoint and showed only parts, so a salesman could be
 * asked about a repair or a build and find nothing. It reads the same
 * catalogue the order screen does, and shows what the merchant site shows.
 */

import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react-native';
import { ThemeProvider } from '../src/context/ThemeContext';
import InventoryScreen from '../src/screens/InventoryScreen';
import { catalogAPI } from '../src/services/api';

jest.setTimeout(30000);

jest.mock('../src/services/api', () => ({
  catalogAPI: { list: jest.fn() },
}));

const PART = {
  kind: 'product', id: 'p1', name: 'Anchor Bolt', category: 'Hardware',
  description: null, price: '12.50', list_total: '12.50', savings: '0.00',
  stock: 40, duration_minutes: null, components: null,
};

const SOLD_OUT = {
  kind: 'product', id: 'p2', name: 'Zinc Sheet', category: 'Metals',
  description: null, price: '99.00', list_total: '99.00', savings: '0.00',
  stock: 0, duration_minutes: null, components: null,
};

const LABOUR = {
  kind: 'service', id: 's1', name: 'Assembly', category: 'Labour',
  description: 'Build and cable-manage a tower', price: '1500.00',
  list_total: '1500.00', savings: '0.00',
  // null, not 0 — labour is not stock-tracked.
  stock: null, duration_minutes: 90, components: null,
};

const COMBO = {
  kind: 'bundle', id: 'b1', name: 'Gaming Build', category: 'Builds',
  description: null, price: '46350.00', list_total: '51500.00', savings: '5150.00',
  stock: 4, duration_minutes: null,
  components: [
    { kind: 'product', id: 'p1', name: 'CPU i5', quantity: 1, unit_price: '18000.00' },
    { kind: 'service', id: 's1', name: 'Assembly', quantity: 1, unit_price: '1500.00' },
  ],
};

const renderScreen = () =>
  render(
    <ThemeProvider>
      <InventoryScreen />
    </ThemeProvider>
  );

// The order the server sends: category, then name.
const CATALOGUE = [COMBO, PART, LABOUR, SOLD_OUT];

const showKind = (label) => fireEvent.press(screen.getByLabelText(`Show ${label}`));

beforeEach(() => {
  jest.clearAllMocks();
  catalogAPI.list.mockResolvedValue({
    data: { items: CATALOGUE, counts: { products: 2, services: 1, bundles: 1 } },
  });
});

describe('what it shows', () => {
  test('opens on parts, with no All option', async () => {
    renderScreen();

    await waitFor(() => expect(screen.getByText(/Anchor Bolt/)).toBeTruthy());
    // One kind at a time, on purpose — a merged list serves neither pricing
    // hardware nor quoting a job.
    expect(screen.queryByLabelText('Show All')).toBeNull();
    expect(screen.queryByText(/🔧 Assembly/)).toBeNull();
    expect(screen.queryByText(/🎁 Gaming Build/)).toBeNull();
  });

  test('groups by category', async () => {
    renderScreen();

    await waitFor(() => expect(screen.getByText('Hardware')).toBeTruthy());
    expect(screen.getByText('Metals')).toBeTruthy();
  });

  test('reaches labour and bundles through the filters', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText(/Anchor Bolt/)).toBeTruthy());

    showKind('Services');
    await waitFor(() => expect(screen.getByText(/🔧 Assembly/)).toBeTruthy());

    showKind('Bundles');
    await waitFor(() => expect(screen.getByText(/🎁 Gaming Build/)).toBeTruthy());
  });

  test('reads the catalogue, not the products endpoint', async () => {
    renderScreen();
    await waitFor(() => expect(catalogAPI.list).toHaveBeenCalled());
  });

  test('summarises how much of each kind there is', async () => {
    renderScreen();
    await waitFor(() =>
      expect(screen.getByText('2 parts · 1 services · 1 bundles')).toBeTruthy()
    );
  });

  test('shows stock for a part', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText('Stock: 40')).toBeTruthy());
  });

  test('shows a bundle as how many can be built', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText(/Anchor Bolt/)).toBeTruthy());
    showKind('Bundles');

    // Not "stock": a bundle holds none of its own, it is limited by its parts.
    await waitFor(() => expect(screen.getByText('Can build: 4')).toBeTruthy());
  });

  test('gives labour no stock badge at all', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText(/Anchor Bolt/)).toBeTruthy());
    showKind('Services');
    await waitFor(() => expect(screen.getByText(/🔧 Assembly/)).toBeTruthy());

    // stock: null must never render as a zero badge, which would read as
    // sold out — labour cannot run out.
    expect(screen.queryByText('Stock: 0')).toBeNull();
    expect(screen.getByText('~90 min')).toBeTruthy();
  });

  test('marks a part with none left as out of stock', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText('Out of Stock')).toBeTruthy());
  });

  test('shows what is in a bundle, and the saving', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText(/Anchor Bolt/)).toBeTruthy());
    showKind('Bundles');

    await waitFor(() => expect(screen.getByText(/CPU i5 ×1, Assembly ×1/)).toBeTruthy());
    expect(screen.getByText(/saves ₹5150\.00/)).toBeTruthy();
  });

  test('shows a service description', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText(/Anchor Bolt/)).toBeTruthy());
    showKind('Services');

    await waitFor(() =>
      expect(screen.getByText('Build and cable-manage a tower')).toBeTruthy()
    );
  });
});

describe('filtering and search', () => {
  test('switches between kinds', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText(/Anchor Bolt/)).toBeTruthy());

    showKind('Services');
    await waitFor(() => expect(screen.queryByText(/Anchor Bolt/)).toBeNull());
    expect(screen.getByText(/🔧 Assembly/)).toBeTruthy();

    showKind('Parts');
    await waitFor(() => expect(screen.getByText(/Anchor Bolt/)).toBeTruthy());
  });

  test('searches by name across every kind', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText(/Anchor Bolt/)).toBeTruthy());

    showKind('Services');
    fireEvent.changeText(screen.getByLabelText('Search by name or category'), 'assembly');

    await waitFor(() => expect(screen.getByText(/🔧 Assembly/)).toBeTruthy());
  });

  test('searches by category', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText(/Anchor Bolt/)).toBeTruthy());

    fireEvent.changeText(screen.getByLabelText('Search by name or category'), 'metals');

    await waitFor(() => expect(screen.getByText(/Zinc Sheet/)).toBeTruthy());
    expect(screen.queryByText(/Anchor Bolt/)).toBeNull();
  });

  test('says so when nothing matches', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText(/Anchor Bolt/)).toBeTruthy());

    fireEvent.changeText(screen.getByLabelText('Search by name or category'), 'zzzz');

    await waitFor(() => expect(screen.getByText('Nothing matches that')).toBeTruthy());
  });

  test('survives a failed read', async () => {
    catalogAPI.list.mockRejectedValue(new Error('network'));
    renderScreen();

    await waitFor(() =>
      expect(screen.getByText('Nothing here yet')).toBeTruthy()
    );
  });
});
